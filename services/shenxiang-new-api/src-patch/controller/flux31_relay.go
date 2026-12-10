package controller

import (
	"errors"

	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
)

func validateFlux31Generation(c *gin.Context, request *dto.ImageRequest, isGeneration bool) error {
	if !isGeneration || c.ContentType() != "application/json" {
		return errors.New("FLUX 3.1 当前仅支持 JSON 图片生成接口")
	}
	return dto.ValidateFlux31ImageRequest(request)
}

func isFlux31RelayChannel(channel *model.Channel) bool {
	if channel == nil || channel.Type != constant.ChannelTypeOpenAI || channel.GetTag() != dto.Flux31ChannelTag ||
		channel.GetBaseURL() != dto.Flux31BaseURL ||
		len(channel.GetParamOverride()) != 0 || len(channel.GetHeaderOverride()) != 0 ||
		channel.GetSetting().PassThroughBodyEnabled {
		return false
	}
	return channel.GetModelMapping() == "" || channel.GetModelMapping() == "{}"
}
