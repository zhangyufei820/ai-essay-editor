package controller

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/setting/model_setting"

	"github.com/gin-gonic/gin"
)

const nanoBanana3Public8KOption = "NanoBanana3Public8K"

func isNanoBanana3RelayChannel(channel *model.Channel) bool {
	// Keep quoted options authoritative even if a channel is edited in the UI.
	if channel == nil || channel.Type != constant.ChannelTypeGemini ||
		channel.GetTag() != "xingren-banana3-image" || strings.TrimRight(channel.GetBaseURL(), "/") != "https://api.tu-zi.com" ||
		channel.GetSetting().PassThroughBodyEnabled || model_setting.GetGlobalSettings().PassThroughRequestEnabled ||
		len(channel.GetParamOverride()) != 0 || channel.GetSetting().SystemPrompt != "" {
		return false
	}
	var mapping map[string]string
	raw := channel.GetModelMapping()
	return raw == "" || (json.Unmarshal([]byte(raw), &mapping) == nil && len(mapping) == 0)
}

func isNanoBanana3SpecialRelayChannel(channel *model.Channel) bool {
	if channel == nil || channel.Type != constant.ChannelTypeGemini ||
		channel.GetTag() != dto.NanoBanana3SpecialTag || channel.GetBaseURL() != dto.NanoBanana3SpecialBaseURL ||
		channel.GetSetting().PassThroughBodyEnabled || model_setting.GetGlobalSettings().PassThroughRequestEnabled ||
		len(channel.GetParamOverride()) != 0 || len(channel.GetHeaderOverride()) != 0 ||
		channel.GetSetting().SystemPrompt != "" || channel.ChannelInfo.IsMultiKey ||
		(channel.GetStatusCodeMapping() != "" && channel.GetStatusCodeMapping() != "{}") {
		return false
	}
	if !((channel.Group == "internal" && channel.Models == "") ||
		(channel.Group == "default" && channel.Models == dto.NanoBanana3SpecialModel)) {
		return false
	}
	var mapping map[string]string
	return json.Unmarshal([]byte(channel.GetModelMapping()), &mapping) == nil &&
		len(mapping) == 1 && mapping[dto.NanoBanana3SpecialModel] == dto.NanoBanana3Model
}

func prepareNanoBanana3Relay(c *gin.Context, info *relaycommon.RelayInfo) error {
	switch request := info.Request.(type) {
	case *dto.ImageRequest:
		if info.RelayMode == relayconstant.RelayModeImagesGenerations || info.RelayMode == relayconstant.RelayModeImagesEdits {
			if err := helper.HydrateNanoBanana3Multipart(c, request); err != nil {
				return err
			}
			return prepareNanoBanana3Image(request, info.UserId)
		}
	case *dto.GeminiChatRequest:
		if dto.IsNanoBanana3SpecialModel(info.OriginModelName) {
			break
		}
		if info.IsStream || !strings.HasSuffix(c.Request.URL.Path, ":generateContent") {
			return errors.New("Nano Banana 3 暂仅支持非流式 generateContent")
		}
		return prepareNanoBanana3Native(c, request, info.UserId)
	case *dto.GeneralOpenAIRequest:
		if dto.IsNanoBanana3SpecialModel(info.OriginModelName) {
			break
		}
		if info.IsStream || info.RelayMode != relayconstant.RelayModeChatCompletions {
			return errors.New("Nano Banana 3 暂仅支持非流式 Chat Completions")
		}
		return prepareNanoBanana3Chat(c, request, info.UserId)
	}
	return errors.New("Nano Banana 3 不支持此接口")
}

func prepareNanoBanana3Image(request *dto.ImageRequest, userID int) error {
	size, err := dto.NanoBanana3ImageSize(request)
	if err != nil {
		return err
	}
	return checkNanoBanana3EightKAccess(size, userID)
}

func checkNanoBanana3EightKAccess(size string, userID int) error {
	if size != "8K" {
		return nil
	}
	common.OptionMapRWMutex.RLock()
	public := common.OptionMap[nanoBanana3Public8KOption] == "true"
	common.OptionMapRWMutex.RUnlock()
	if userID <= 0 || (userID != 1 && !public) {
		return errors.New("Nano Banana 3 的 8K 暂未开放")
	}
	return nil
}

func prepareNanoBanana3Native(c *gin.Context, request *dto.GeminiChatRequest, userID int) error {
	config := request.GenerationConfig
	if config.Temperature != nil || config.TopP != nil || config.TopK != nil ||
		config.Logprobs != nil || config.ResponseLogprobs != nil || config.Seed != nil ||
		config.ResponseSchema != nil || len(config.ResponseJsonSchema) != 0 ||
		len(request.GetTools()) != 0 || request.ToolConfig != nil {
		return errors.New("Nano Banana 3 暂不支持此采样、结构化输出或工具参数")
	}
	if len(request.Contents) == 0 || len(request.Requests) != 0 {
		return errors.New("Nano Banana 3 需要有效的对话内容")
	}
	for _, modality := range config.ResponseModalities {
		if modality != "IMAGE" && modality != "TEXT" {
			return errors.New("Nano Banana 3 仅支持输出图片和文字")
		}
	}
	refs, photoBytes := 0, 0
	for _, turn := range request.Contents {
		for _, part := range turn.Parts {
			if part.FileData != nil || part.FunctionCall != nil || part.FunctionResponse != nil {
				return errors.New("Nano Banana 3 当前渠道暂未开放文件 URI 和工具消息")
			}
			inline := part.InlineData
			if inline == nil {
				continue
			}
			switch inline.MimeType {
			case "image/png", "image/jpeg", "image/webp":
			default:
				return errors.New("Nano Banana 3 当前渠道仅开放 PNG、JPEG 和 WebP 参考图")
			}
			refs++
			photoBytes += base64.StdEncoding.DecodedLen(len(inline.Data))
			if refs > dto.NanoBanana3MaxImages || photoBytes > dto.NanoBanana3ReferenceBytes {
				return errors.New("Nano Banana 3 最多接受 14 张参考图，图片合计不超过 14 MiB")
			}
		}
	}
	generation, err := json.Marshal(config)
	if err != nil {
		return err
	}
	if err := setNanoBanana3RelayConfig(c, &request.GenerationConfig, &dto.ImageRequest{GenerationConfig: generation}, userID); err != nil {
		return err
	}
	request.GenerationConfig.ResponseModalities = []string{"IMAGE"}
	for _, modality := range config.ResponseModalities {
		if modality == "TEXT" {
			request.GenerationConfig.ResponseModalities = []string{"TEXT", "IMAGE"}
			break
		}
	}
	return nil
}

func prepareNanoBanana3Chat(c *gin.Context, request *dto.GeneralOpenAIRequest, userID int) error {
	if request.Temperature != nil || request.TopP != nil || request.TopK != nil ||
		request.LogProbs != nil || request.TopLogProbs != nil || request.Seed != nil ||
		len(request.Tools) != 0 || len(request.Functions) != 0 || request.ResponseFormat != nil {
		return errors.New("Nano Banana 3 暂不支持此采样、结构化输出或工具参数")
	}
	if request.N != nil && *request.N != 1 {
		return errors.New("Nano Banana 3 每次支持一个候选结果")
	}
	var fields struct {
		GenerationConfig json.RawMessage `json:"generationConfig"`
		ImageSize        string          `json:"image_size"`
		AspectRatio      string          `json:"aspect_ratio"`
	}
	if err := common.UnmarshalBodyReusable(c, &fields); err != nil {
		return err
	}
	pricingRequest := &dto.ImageRequest{
		GenerationConfig: fields.GenerationConfig,
		ImageSize:        fields.ImageSize,
		AspectRatio:      fields.AspectRatio,
		Size:             request.Size,
		ExtraBody:        request.ExtraBody,
	}
	return setNanoBanana3RelayConfig(c, nil, pricingRequest, userID)
}

func setNanoBanana3RelayConfig(c *gin.Context, config *dto.GeminiChatGenerationConfig, request *dto.ImageRequest, userID int) error {
	options, err := dto.ParseNanoBanana3ImageOptions(request)
	if err != nil {
		return err
	}
	if err := checkNanoBanana3EightKAccess(options.BillingSize, userID); err != nil {
		return err
	}
	if config != nil {
		config.ImageConfig, err = json.Marshal(options.ImageConfig)
		if err != nil {
			return err
		}
		config.ThinkingConfig = options.ThinkingConfig
	}
	helper.SetNanoBanana3PricingRequest(c, request)
	return nil
}
