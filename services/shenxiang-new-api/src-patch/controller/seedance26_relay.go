package controller

import (
	"net/http"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/gin-gonic/gin"
)

func isSeedance26VideoRoute(c *gin.Context, info *relaycommon.RelayInfo, channel *model.Channel) bool {
	if c.Request.Method != http.MethodPost || c.Request.URL.Path != "/v1/videos" ||
		channel.Type != constant.ChannelTypeSora || channel.Status != common.ChannelStatusEnabled ||
		channel.GetTag() != dto.Seedance26ChannelTag || channel.GetBaseURL() != dto.Seedance26BaseURL ||
		channel.GetModelMapping() != "{}" || len(channel.GetHeaderOverride()) != 0 || len(channel.GetParamOverride()) != 0 {
		return false
	}
	if channel.Models == dto.Seedance26Model+","+dto.Seedance26FlashModel {
		return channel.Group == dto.Seedance26Groups
	}
	_, explicit := common.GetContextKey(c, constant.ContextKeyTokenSpecificChannelId)
	return channel.Models == "" && channel.Group == "internal" && info.UserId == 1 && explicit
}
