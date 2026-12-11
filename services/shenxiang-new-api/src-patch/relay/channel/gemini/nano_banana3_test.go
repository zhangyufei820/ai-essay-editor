package gemini

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/dto"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/constant"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

type squareGrayNanoBanana3Image struct{ size int }

func (squareGrayNanoBanana3Image) ColorModel() color.Model { return color.GrayModel }
func (img squareGrayNanoBanana3Image) Bounds() image.Rectangle {
	return image.Rect(0, 0, img.size, img.size)
}
func (squareGrayNanoBanana3Image) At(_, _ int) color.Color { return color.Gray{Y: 128} }

func TestNanoBanana3EightKForwardsOutputOptions(t *testing.T) {
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", nil)
	request := dto.ImageRequest{
		Model: dto.NanoBanana3Model, Prompt: "Draw a ceramic mug",
		ImageSize: "8K", AspectRatio: "1:1",
		GenerationConfig: json.RawMessage(`{"imageConfig":{"background":"OPAQUE","imageOutputOptions":{"mimeType":"image/jpeg"}}}`),
	}
	converted, err := convertNanoBanana3ImageRequest(ctx, request)
	require.NoError(t, err)
	require.JSONEq(t, `{"imageSize":"8K","aspectRatio":"1:1","background":"OPAQUE","imageOutputOptions":{"mimeType":"image/jpeg"}}`, string(converted.GenerationConfig.ImageConfig))
	options, err := dto.ParseNanoBanana3ImageOptions(&request)
	require.NoError(t, err)
	require.Equal(t, "image/jpeg", options.ImageConfig.ImageOutputOptions.MimeType)
}

func TestNanoBanana3EightKRequiresFullSizeDecodableJPEG(t *testing.T) {
	var buffer bytes.Buffer
	require.NoError(t, jpeg.Encode(&buffer, squareGrayNanoBanana3Image{8192}, nil))
	fullSize := bytes.Clone(buffer.Bytes())
	buffer.Reset()
	require.NoError(t, jpeg.Encode(&buffer, image.NewGray(image.Rect(0, 0, 128, 128)), nil))
	request := &dto.ImageRequest{
		ImageSize: "8K", AspectRatio: "1:1", OutputFormat: json.RawMessage(`"jpeg"`),
	}
	for _, test := range []struct {
		name string
		data []byte
		want string
	}{
		{"full size", fullSize, ""},
		{"downgrade", buffer.Bytes(), "尺寸与请求不符"},
		{"truncated after the JPEG header", fullSize[:len(fullSize)/2], "图片不完整"},
	} {
		t.Run(test.name, func(t *testing.T) {
			ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
			part := dto.GeminiPart{InlineData: &dto.GeminiInlineData{
				MimeType: "image/jpeg", Data: base64.StdEncoding.EncodeToString(test.data),
			}}
			response := dto.GeminiChatResponse{Candidates: []dto.GeminiChatCandidate{
				{Content: dto.GeminiChatContent{Parts: []dto.GeminiPart{part}}},
			}}
			images, err := ValidateNanoBanana3ImageData(ctx, request, response)
			if test.want != "" {
				require.ErrorContains(t, err, test.want)
				require.Empty(t, images)
				return
			}
			require.NoError(t, err)
			require.Len(t, images, 1)
			require.Equal(t, part.InlineData.Data, images[0].B64Json)
		})
	}
}

func TestNanoBanana3EightKChecksProviderResolutionAndShape(t *testing.T) {
	for _, sample := range []struct {
		width, height int
		aspect        string
		valid         bool
	}{
		{8192, 8192, "1:1", true}, {10880, 6120, "16:9", true},
		{9984, 6656, "3:2", true}, {22528, 2816, "8:1", true},
		{2816, 22528, "1:8", true}, {10880, 6120, "", true},
		{8192, 8192, "16:9", false}, {4096, 4096, "1:1", false},
		{22528, 22528, "1:1", false},
	} {
		opts := dto.NanoBanana3ImageOptions{BillingSize: "8K", ImageConfig: dto.NanoBanana3ImageConfig{AspectRatio: sample.aspect}}
		require.Equal(t, sample.valid, nanoBanana3OutputFitsRequest(image.Config{Width: sample.width, Height: sample.height}, opts))
	}
}

func TestNanoBanana3RefusesOpaqueOrBrokenTransparentPNG(t *testing.T) {
	request := &dto.ImageRequest{ImageSize: "1K", Background: json.RawMessage(`"transparent"`)}
	var encoded bytes.Buffer
	require.NoError(t, png.Encode(&encoded, image.NewGray(image.Rect(0, 0, 16, 16))))
	for _, data := range [][]byte{encoded.Bytes(), encoded.Bytes()[:len(encoded.Bytes())-8]} {
		response := dto.GeminiChatResponse{Candidates: []dto.GeminiChatCandidate{
			{Content: dto.GeminiChatContent{Parts: []dto.GeminiPart{{InlineData: &dto.GeminiInlineData{
				MimeType: "image/png", Data: base64.StdEncoding.EncodeToString(data),
			}}}}},
		}}
		_, err := ValidateNanoBanana3ImageData(nil, request, response)
		require.Error(t, err)
	}
}

func TestNanoBanana3ReusesNativeGeminiImageRelay(t *testing.T) {
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx.Request = httptest.NewRequest(http.MethodPost, "/pg/images/generations", nil)
	info := &relaycommon.RelayInfo{
		RelayMode: constant.RelayModeImagesGenerations,
		ChannelMeta: &relaycommon.ChannelMeta{
			ChannelBaseUrl:    "https://provider.example",
			UpstreamModelName: dto.NanoBanana3Model,
		},
	}
	adaptor := &Adaptor{}
	url, err := adaptor.GetRequestURL(info)
	require.NoError(t, err)
	require.Equal(t, "https://provider.example/v1beta/models/"+dto.NanoBanana3Model+":generateContent", url)

	request := dto.ImageRequest{
		Model:            dto.NanoBanana3Model,
		Prompt:           "Draw a ceramic mug",
		ImageSize:        "4K",
		AspectRatio:      "1:8",
		GenerationConfig: json.RawMessage(`{"imageConfig":{"background":"TRANSPARENT"},"thinkingConfig":{"thinkingLevel":"HIGH"}}`),
	}
	converted, err := adaptor.ConvertImageRequest(ctx, info, request)
	require.NoError(t, err)
	native := converted.(*dto.GeminiChatRequest)
	require.Equal(t, []string{"IMAGE"}, native.GenerationConfig.ResponseModalities)
	require.Equal(t, "HIGH", native.GenerationConfig.ThinkingConfig.ThinkingLevel)
	require.JSONEq(t, `{"imageSize":"4K","aspectRatio":"1:8","background":"TRANSPARENT","imageOutputOptions":{"mimeType":"image/png"}}`, string(native.GenerationConfig.ImageConfig))
}

func TestNanoBanana3ValidatesOneOutputBeforeBilling(t *testing.T) {
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	var buffer bytes.Buffer
	require.NoError(t, png.Encode(&buffer, image.NewRGBA(image.Rect(0, 0, 768, 512))))
	render := dto.GeminiPart{InlineData: &dto.GeminiInlineData{
		MimeType: "image/png",
		Data:     base64.StdEncoding.EncodeToString(buffer.Bytes()),
	}}
	response := dto.GeminiChatResponse{Candidates: []dto.GeminiChatCandidate{
		{Content: dto.GeminiChatContent{Parts: []dto.GeminiPart{
			{Thought: true, InlineData: render.InlineData},
			render,
		}}},
	}}

	request := &dto.ImageRequest{Model: dto.NanoBanana3Model, ImageSize: "768x512"}
	output, err := ValidateNanoBanana3ImageData(ctx, request, response)
	require.NoError(t, err)
	require.Len(t, output, 1)
	require.Equal(t, render.InlineData.Data, output[0].B64Json)

	request.ImageSize = "4K"
	_, err = ValidateNanoBanana3ImageData(ctx, request, response)
	require.ErrorContains(t, err, "图片尺寸与请求不符")
	request.ImageSize = "768x512"
	response.Candidates[0].Content.Parts = append(response.Candidates[0].Content.Parts, render)
	_, err = ValidateNanoBanana3ImageData(ctx, request, response)
	require.ErrorContains(t, err, "未返回一张可用图片")
}

func TestNanoBanana3ImageRelayDeliversRequestedPNG(t *testing.T) {
	var upstream bytes.Buffer
	require.NoError(t, jpeg.Encode(&upstream, image.NewGray(image.Rect(0, 0, 4096, 4096)), nil))
	response := func(data []byte) io.ReadCloser {
		body, err := json.Marshal(dto.GeminiChatResponse{Candidates: []dto.GeminiChatCandidate{
			{Content: dto.GeminiChatContent{Parts: []dto.GeminiPart{
				{InlineData: &dto.GeminiInlineData{
					MimeType: "image/jpeg",
					Data:     base64.StdEncoding.EncodeToString(data),
				}},
			}}},
		}})
		require.NoError(t, err)
		return io.NopCloser(bytes.NewReader(body))
	}
	for _, tc := range []struct {
		name   string
		size   string
		config string
		data   []byte
		reject string
	}{
		{"converts a valid 4K JPEG", "4K", `{"imageConfig":{"imageOutputOptions":{"mimeType":"image/png"}}}`, upstream.Bytes(), ""},
		{"rejects JPEG for transparent PNG", "4K", `{"imageConfig":{"background":"TRANSPARENT"}}`, upstream.Bytes(), "图片格式与请求不符"},
		{"rejects corrupt JPEG", "4K", `{"imageConfig":{"imageOutputOptions":{"mimeType":"image/png"}}}`, upstream.Bytes()[:1024], "图片不完整"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			ctx, _ := gin.CreateTestContext(recorder)
			ctx.Request = httptest.NewRequest(http.MethodPost, "/pg/images/generations", nil)
			info := &relaycommon.RelayInfo{
				Request: &dto.ImageRequest{
					Model: dto.NanoBanana3Model, ImageSize: tc.size, GenerationConfig: json.RawMessage(tc.config),
				},
				ChannelMeta: &relaycommon.ChannelMeta{UpstreamModelName: dto.NanoBanana3Model},
			}
			_, relayErr := GeminiImageHandler(ctx, info, &http.Response{StatusCode: http.StatusOK, Body: response(tc.data)})
			if tc.reject != "" {
				require.ErrorContains(t, relayErr, tc.reject)
				require.Empty(t, recorder.Body.String())
				return
			}
			require.Nil(t, relayErr)
			var result dto.ImageResponse
			require.NoError(t, json.Unmarshal(recorder.Body.Bytes(), &result))
			require.Len(t, result.Data, 1)
			delivered, err := png.Decode(base64.NewDecoder(base64.StdEncoding, strings.NewReader(result.Data[0].B64Json)))
			require.NoError(t, err)
			require.Equal(t, image.Rect(0, 0, 4096, 4096), delivered.Bounds())
		})
	}
}
