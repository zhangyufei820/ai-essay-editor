package gemini

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/png"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/dto"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/constant"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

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
