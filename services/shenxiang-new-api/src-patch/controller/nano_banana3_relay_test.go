package controller

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/jpeg"
	"net/http"
	"net/http/httptest"
	"path/filepath"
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

func TestNanoBanana3EightKAdmissionAndStatus(t *testing.T) {
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest("POST", "/v1/images/generations", nil)
	request := &dto.ImageRequest{
		ImageSize: "8K", AspectRatio: "1:1", OutputFormat: json.RawMessage(`"jpeg"`),
	}
	info := &relaycommon.RelayInfo{Request: request, UserId: 1, RelayMode: relayconstant.RelayModeImagesGenerations}
	common.OptionMapRWMutex.Lock()
	previous := common.OptionMap
	common.OptionMap = map[string]string{}
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		defer common.OptionMapRWMutex.Unlock()
		common.OptionMap = previous
	})
	statusFlag := func() bool {
		response := httptest.NewRecorder()
		status, _ := gin.CreateTestContext(response)
		status.Request = httptest.NewRequest("GET", "/api/status", nil)
		GetStatus(status)
		var result struct {
			Data map[string]interface{} `json:"data"`
		}
		require.NoError(t, json.Unmarshal(response.Body.Bytes(), &result))
		flag, exists := result.Data["nano_banana3_8k_enabled"].(bool)
		require.True(t, exists)
		return flag
	}
	require.False(t, statusFlag())
	require.NoError(t, prepareNanoBanana3Relay(c, info))
	info.UserId = 2
	require.ErrorContains(t, prepareNanoBanana3Relay(c, info), "暂未开放")
	common.OptionMapRWMutex.Lock()
	common.OptionMap[nanoBanana3Public8KOption] = "true"
	common.OptionMapRWMutex.Unlock()
	require.True(t, statusFlag())
	require.NoError(t, prepareNanoBanana3Relay(c, info))
	info.RelayMode = relayconstant.RelayModeImagesEdits
	require.NoError(t, prepareNanoBanana3Relay(c, info))
	info.UserId = 0
	require.ErrorContains(t, prepareNanoBanana3Relay(c, info), "暂未开放")
	info.UserId = 2
	info.Request = &dto.GeminiChatRequest{
		Contents:         []dto.GeminiChatContent{{Role: "user", Parts: []dto.GeminiPart{{Text: "Draw a blue circle."}}}},
		GenerationConfig: dto.GeminiChatGenerationConfig{ImageConfig: []byte(`{"imageSize":"8K","aspectRatio":"16:9"}`)},
	}
	info.RelayMode = relayconstant.RelayModeGemini
	c.Request = httptest.NewRequest("POST", "/v1beta/models/"+dto.NanoBanana3Model+":generateContent", nil)
	require.NoError(t, prepareNanoBanana3Relay(c, info))
	info.RelayMode = relayconstant.RelayModeChatCompletions
	info.Request = &dto.GeneralOpenAIRequest{}
	c.Request = httptest.NewRequest("POST", "/v1/chat/completions", bytes.NewBufferString(`{"image_size":"8K","aspect_ratio":"3:2"}`))
	c.Request.Header.Set("Content-Type", "application/json")
	require.NoError(t, prepareNanoBanana3Relay(c, info))
}

func TestNanoBanana3MediaCacheKeepsJPEGExtension(t *testing.T) {
	cacheRoot := setupPlaygroundServeMediaTest(t)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest("POST", "/pg/images/generations", nil)
	c.Set("id", 1)
	var encoded bytes.Buffer
	require.NoError(t, jpeg.Encode(&encoded, image.NewGray(image.Rect(0, 0, 32, 32)), nil))
	item, err := cachePlaygroundImageTaskData(c, &model.Task{TaskID: "banana3-cache-test"},
		&playgroundImageTaskPayload{Model: dto.NanoBanana3Model},
		dto.ImageData{B64Json: base64.StdEncoding.EncodeToString(encoded.Bytes())})
	require.NoError(t, err)
	require.Equal(t, ".jpg", filepath.Ext(item.Filename))
	require.FileExists(t, filepath.Join(cacheRoot, "u-1", item.Filename))
	require.Equal(t, "32x32", item.Metadata["actual_size"])
	response := requestPlaygroundServeMedia(t, 1, 0, "/pg/media/files/u-1/"+item.Filename+"?download=1")
	require.Equal(t, http.StatusOK, response.Code)
	require.Equal(t, "image/jpeg", response.Header().Get("Content-Type"))
	require.Equal(t, `attachment; filename="`+item.Filename+`"`, response.Header().Get("Content-Disposition"))
	require.Equal(t, encoded.Bytes(), response.Body.Bytes())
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

func TestNanoBanana3SpecialChannelIsIsolated(t *testing.T) {
	base, tag := dto.NanoBanana3SpecialBaseURL, dto.NanoBanana3SpecialTag
	mapping := `{"gemini-nano-banana-3-special":"gemini-nano-banana-3"}`
	ch := &model.Channel{Type: constant.ChannelTypeGemini, BaseURL: &base, Tag: &tag, ModelMapping: &mapping, Group: "internal"}
	require.True(t, isNanoBanana3SpecialRelayChannel(ch))
	require.False(t, isNanoBanana3RelayChannel(ch))
	base = "https://example.com"
	require.False(t, isNanoBanana3SpecialRelayChannel(ch))
	base = dto.NanoBanana3SpecialBaseURL
	mapping = "{}"
	require.False(t, isNanoBanana3SpecialRelayChannel(ch))
}
