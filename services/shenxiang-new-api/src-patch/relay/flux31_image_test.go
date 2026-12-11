package relay

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/jpeg"
	"image/png"
	"io"
	"mime"
	"mime/multipart"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/dto"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestFlux31RequiresOneCompleteSquareImage(t *testing.T) {
	makeJPEG := func(width, height int) []byte {
		var img bytes.Buffer
		require.NoError(t, jpeg.Encode(&img, image.NewGray(image.Rect(0, 0, width, height)), nil))
		return img.Bytes()
	}
	square := makeJPEG(1024, 1024)
	valid := dto.ImageData{B64Json: base64.StdEncoding.EncodeToString(square)}
	var pngImage bytes.Buffer
	require.NoError(t, png.Encode(&pngImage, image.NewGray(image.Rect(0, 0, 1024, 1024))))
	for _, tc := range []struct {
		name  string
		items []dto.ImageData
		ok    bool
	}{
		{"valid", []dto.ImageData{valid}, true},
		{"PNG format", []dto.ImageData{{B64Json: base64.StdEncoding.EncodeToString(pngImage.Bytes())}}, false},
		{"empty", nil, false},
		{"two", []dto.ImageData{valid, valid}, false},
		{"url only", []dto.ImageData{{Url: "https://example.org/image.jpg"}}, false},
		{"bad dimensions", []dto.ImageData{{B64Json: base64.StdEncoding.EncodeToString(makeJPEG(512, 512))}}, false},
		{"truncated image", []dto.ImageData{{B64Json: base64.StdEncoding.EncodeToString(square[:len(square)/2])}}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			body, err := json.Marshal(dto.ImageResponse{Data: tc.items})
			require.NoError(t, err)
			result, err := flux31ImageResult(body, image.Pt(1024, 1024))
			if tc.ok {
				require.NoError(t, err)
				require.Equal(t, []dto.ImageData{valid}, result.Data)
			} else {
				require.Error(t, err)
			}
		})
	}
}

func TestFlux31RelayRebuildsEditFromParsedFile(t *testing.T) {
	var upload, reference bytes.Buffer
	require.NoError(t, png.Encode(&reference, image.NewGray(image.Rect(0, 0, 8, 8))))
	writer := multipart.NewWriter(&upload)
	for key, value := range map[string]string{
		"model": dto.Flux31Model, "prompt": "make it red", "size": "1536x1024", "group": "default",
	} {
		require.NoError(t, writer.WriteField(key, value))
	}
	part, err := writer.CreateFormFile("image[]", "user-private-filename.bin")
	require.NoError(t, err)
	_, err = part.Write(reference.Bytes())
	require.NoError(t, err)
	require.NoError(t, writer.Close())
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx.Request = httptest.NewRequest("POST", "/v1/images/edits", &upload)
	ctx.Request.Header.Set("Content-Type", writer.FormDataContentType())
	req, err := helper.GetAndValidOpenAIImageRequest(ctx, relayconstant.RelayModeImagesEdits)
	require.NoError(t, err)
	defer ctx.Request.MultipartForm.RemoveAll()
	require.NoError(t, dto.ValidateFlux31ImageRequest(req))
	body, err := flux31UpstreamBody(ctx, req, true)
	require.NoError(t, err)
	mediaType, params, err := mime.ParseMediaType(ctx.Request.Header.Get("Content-Type"))
	require.NoError(t, err)
	require.Equal(t, gin.MIMEMultipartPOSTForm, mediaType)
	form, err := multipart.NewReader(bytes.NewReader(body), params["boundary"]).ReadForm(1 << 20)
	require.NoError(t, err)
	defer form.RemoveAll()
	require.Equal(t, map[string][]string{
		"model": {dto.Flux31Model}, "prompt": {"make it red"}, "size": {"1536x1024"},
		"n": {"1"}, "response_format": {"b64_json"},
	}, form.Value)
	require.Len(t, form.File, 1)
	require.Len(t, form.File["image"], 1)
	item := form.File["image"][0]
	require.Equal(t, "reference.png", item.Filename)
	require.Equal(t, "image/png", item.Header.Get("Content-Type"))
	file, err := item.Open()
	require.NoError(t, err)
	defer file.Close()
	data, err := io.ReadAll(file)
	require.NoError(t, err)
	require.Equal(t, reference.Bytes(), data)
}

func TestFlux31ChecksRequestedAspectRatio(t *testing.T) {
	var img bytes.Buffer
	require.NoError(t, jpeg.Encode(&img, image.NewGray(image.Rect(0, 0, 1536, 1024)), nil))
	body, err := json.Marshal(dto.ImageResponse{Data: []dto.ImageData{{B64Json: base64.StdEncoding.EncodeToString(img.Bytes())}}})
	require.NoError(t, err)
	_, err = flux31ImageResult(body, image.Pt(1536, 1024))
	require.NoError(t, err)
	_, err = flux31ImageResult(body, image.Pt(1024, 1536))
	require.Error(t, err)
}
