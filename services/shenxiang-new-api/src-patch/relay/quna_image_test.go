package relay

import (
	"bytes"
	"context"
	"encoding/base64"
	"image"
	"image/png"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func qunaPNG(t *testing.T, size image.Point) []byte {
	t.Helper()
	var buf bytes.Buffer
	require.NoError(t, png.Encode(&buf, image.NewGray(image.Rectangle{Max: size})))
	return buf.Bytes()
}

func TestQunaImageValidatesCompleteOutputAndStripsProviderMetadata(t *testing.T) {
	for _, size := range []image.Point{image.Pt(1024, 1024), image.Pt(2048, 1152), image.Pt(3840, 2160)} {
		data := qunaPNG(t, size)
		b64 := base64.StdEncoding.EncodeToString(data)
		source := `{"data":[{"url":"https://example.org/result","revised_prompt":"private"}]}`
		result, actual, err := parseQunaImageResult(t.Context(), []byte(source), size, func(_ context.Context, url string) ([]byte, error) {
			require.Equal(t, "https://example.org/result", url)
			return data, nil
		})
		require.NoError(t, err)
		require.Equal(t, size, actual)
		require.Equal(t, []dto.ImageData{{B64Json: b64}}, result.Data)
		body := []byte(`{"data":[{"b64_json":"` + b64 + `"}]}`)
		result, actual, err = parseQunaImageResult(t.Context(), body, size, nil)
		require.NoError(t, err)
		require.Equal(t, size, actual)
		require.Equal(t, b64, result.Data[0].B64Json)
		truncated := base64.StdEncoding.EncodeToString(data[:len(data)/2])
		_, _, err = parseQunaImageResult(t.Context(), []byte(`{"data":[{"b64_json":"`+truncated+`"}]}`), size, nil)
		require.ErrorIs(t, err, errQunaImageInvalidOutput)
	}
	for _, body := range []string{`{}`, `{"data":[]}`, `{"data":[{},{}]}`, `{"error":{"message":"private"}}`} {
		_, _, err := parseQunaImageResult(t.Context(), []byte(body), image.Pt(1024, 1024), nil)
		require.Error(t, err)
		require.NotErrorIs(t, err, errQunaImageInvalidOutput)
	}
}

func TestQunaImageAutoUsesDeliveredDimensions(t *testing.T) {
	size := image.Pt(1674, 939)
	b64 := base64.StdEncoding.EncodeToString(qunaPNG(t, size))
	body := []byte(`{"data":[{"b64_json":"` + b64 + `"}]}`)
	_, actual, err := parseQunaImageResult(t.Context(), body, image.Point{}, nil)
	require.NoError(t, err)
	require.Equal(t, size, actual)
	_, _, err = parseQunaImageResult(t.Context(), body, image.Pt(2160, 3840), nil)
	require.ErrorIs(t, err, errQunaImageInvalidOutput)
}

type qunaImageTransport func(*http.Request) (*http.Response, error)

func (transport qunaImageTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	return transport(r)
}

func TestQunaImageFallbackRequiresConfirmedRejectionOrInvalidOutput(t *testing.T) {
	client := service.GetHttpClient()
	if client == nil {
		client = http.DefaultClient
	}
	previous := client.Transport
	t.Cleanup(func() { client.Transport = previous })
	wrongSize := base64.StdEncoding.EncodeToString(qunaPNG(t, image.Pt(2048, 2048)))
	for _, tc := range []struct {
		name     string
		status   int
		response string
		fallback bool
	}{
		{"rate limited", 429, "", true},
		{"wrong aspect ratio", 200, `{"data":[{"b64_json":"` + wrongSize + `"}]}`, true},
		{"transport timeout", 0, "", false},
		{"gateway timeout", 504, "", false},
		{"invalid response", 200, "incomplete", false},
		{"ambiguous failure", 500, "", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			ctx, _ := gin.CreateTestContext(recorder)
			ctx.Request = httptest.NewRequest("POST", "/v1/images/generations", nil)
			request := &dto.ImageRequest{Model: dto.QunaImage26Model, Prompt: "city", Size: "2048x1152"}
			info := &relaycommon.RelayInfo{
				OriginModelName: request.Model, RelayMode: relayconstant.RelayModeImagesGenerations,
				ChannelMeta: &relaycommon.ChannelMeta{
					ChannelBaseUrl: dto.QunaImageBaseURL, ApiType: constant.APITypeOpenAI,
					UpstreamModelName: dto.QunaImageUpstreamForTag(request.Model, "quna-image-v1-26-flare"),
				},
			}
			calls := 0
			client.Transport = qunaImageTransport(func(r *http.Request) (*http.Response, error) {
				calls++
				require.Equal(t, dto.QunaImageBaseURL+"/v1/images/generations", r.URL.String())
				body, err := io.ReadAll(r.Body)
				require.NoError(t, err)
				require.JSONEq(t, `{"model":"gpt-image-2.6-flare-超分","prompt":"city","size":"2048x1152","n":1,"response_format":"b64_json"}`, string(body))
				if tc.status == 0 {
					return nil, context.DeadlineExceeded
				}
				return &http.Response{StatusCode: tc.status, Body: io.NopCloser(strings.NewReader(tc.response))}, nil
			})
			require.NotNil(t, relayQunaImage(ctx, info, request))
			require.Equal(t, 1, calls)
			require.Empty(t, recorder.Body.String())
			require.Equal(t, tc.fallback, ctx.GetBool(QunaImageCanFallbackKey))
			info.UpstreamModelName = dto.QunaImageUpstreamForTag(dto.QunaImage25Model, "quna-image-v1-25")
			require.NotNil(t, relayQunaImage(ctx, info, request))
			require.Equal(t, 1, calls)
		})
	}
}

func TestQunaImageEditCanRebuildFileForEachRoute(t *testing.T) {
	original := qunaPNG(t, image.Pt(48, 32))
	var upload bytes.Buffer
	writer := multipart.NewWriter(&upload)
	for field, value := range map[string]string{"group": "default", "model": dto.QunaImage25Model, "prompt": "change", "size": "3840x2160"} {
		require.NoError(t, writer.WriteField(field, value))
	}
	file, err := writer.CreateFormFile("image", "private-filename.jpg")
	require.NoError(t, err)
	_, err = file.Write(original)
	require.NoError(t, err)
	require.NoError(t, writer.Close())
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest("POST", "/v1/images/edits", &upload)
	c.Request.Header.Set("Content-Type", writer.FormDataContentType())
	const mode = relayconstant.RelayModeImagesEdits
	request, err := helper.GetAndValidOpenAIImageRequest(c, mode)
	require.NoError(t, err)
	defer c.Request.MultipartForm.RemoveAll()
	require.NoError(t, helper.ValidateQunaImageRequest(c, request, mode))
	for _, suffix := range []string{"", "-flare", "-sunburst"} {
		name := dto.QunaImageUpstreamForTag(request.Model, "quna-image-v1-25"+suffix)
		body, contentType, err := qunaImageRequestBody(c, request, name, true)
		require.NoError(t, err)
		_, parameters, err := mime.ParseMediaType(contentType)
		require.NoError(t, err)
		form, err := multipart.NewReader(bytes.NewReader(body), parameters["boundary"]).ReadForm(1 << 20)
		require.NoError(t, err)
		require.Equal(t, map[string][]string{
			"model": {name}, "prompt": {"change"}, "size": {"3840x2160"}, "n": {"1"}, "response_format": {"b64_json"},
		}, form.Value)
		header := form.File["image"][0]
		require.Equal(t, "reference.png", header.Filename)
		reader, err := header.Open()
		require.NoError(t, err)
		content, err := io.ReadAll(reader)
		require.NoError(t, err)
		require.Equal(t, original, content)
		require.NoError(t, reader.Close())
		require.NoError(t, form.RemoveAll())
	}
}
