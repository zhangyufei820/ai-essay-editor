package controller

import (
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestNanoBanana3NativeNormalizesQuoteAndRejectsUnverifiedModes(t *testing.T) {
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest("POST", "/v1beta/models/"+dto.NanoBanana3Model+":generateContent", nil)
	request := &dto.GeminiChatRequest{
		Contents: []dto.GeminiChatContent{{Role: "user", Parts: []dto.GeminiPart{{Text: "Draw a blue circle."}}}},
		GenerationConfig: dto.GeminiChatGenerationConfig{
			ImageConfig:        []byte(`{"imageSize":"2K","aspectRatio":"1:1"}`),
			ResponseModalities: []string{"IMAGE", "TEXT"},
		},
	}
	info := &relaycommon.RelayInfo{Request: request, RelayMode: relayconstant.RelayModeGemini}
	require.NoError(t, prepareNanoBanana3Relay(c, info))
	pricing, ok := helper.NanoBanana3PricingRequest(c, request)
	require.True(t, ok)
	tier, err := dto.NanoBanana3ImageSize(pricing)
	require.NoError(t, err)
	require.Equal(t, "2K", tier)
	require.Equal(t, []string{"TEXT", "IMAGE"}, request.GenerationConfig.ResponseModalities)

	request.GenerationConfig.ImageConfig = []byte(`{"imageSize":"8K"}`)
	require.ErrorContains(t, prepareNanoBanana3Relay(c, info), "8K")
	request.GenerationConfig.ImageConfig = []byte(`{"task":"SVG_LAYERING"}`)
	require.ErrorContains(t, prepareNanoBanana3Relay(c, info), "不支持")
	info.IsStream = true
	require.ErrorContains(t, prepareNanoBanana3Relay(c, info), "非流式")
}

func TestNanoBanana3MediaUploadPolicyMatchesAdapter(t *testing.T) {
	policy := playgroundMediaPolicyFor(dto.NanoBanana3Model, "image_edit")
	require.Equal(t, dto.NanoBanana3MaxImages, policy.MaxImages)
	require.EqualValues(t, dto.NanoBanana3ReferenceBytes, policy.MaxImageBytes)
	require.EqualValues(t, dto.NanoBanana3ReferenceBytes, policy.MaxTotalBytes)
}

func TestNanoBanana3KeepsSelectedChannelContract(t *testing.T) {
	setupSystemTokenControllerTestDB(t)
	base := "https://api.tu-zi.com"
	tag := "xingren-banana3-image"
	staged := &model.Channel{Type: constant.ChannelTypeGemini, Status: common.ChannelStatusEnabled, BaseURL: &base, Tag: &tag}
	require.NoError(t, model.DB.Create(staged).Error)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Set("channel_id", staged.Id)
	info := &relaycommon.RelayInfo{OriginModelName: dto.NanoBanana3Model}
	channel, relayErr := getChannel(c, info, &service.RetryParam{Ctx: c, Retry: common.GetPointer(0)})
	require.Nil(t, relayErr)
	require.True(t, isNanoBanana3RelayChannel(channel))
}
