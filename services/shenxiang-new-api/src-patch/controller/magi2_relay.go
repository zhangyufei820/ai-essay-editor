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

func isMagi2VideoRoute(c *gin.Context, info *relaycommon.RelayInfo, channel *model.Channel) bool {
	if c == nil || c.Request == nil || info == nil || channel == nil ||
		c.Request.Method != http.MethodPost || !isVideoTaskPath(c) ||
		channel.Type != constant.ChannelTypeSora || channel.Status != common.ChannelStatusEnabled ||
		channel.GetTag() != dto.Magi2ChannelTag || channel.GetBaseURL() != dto.Magi2BaseURL ||
		channel.GetModelMapping() != "{}" || len(channel.GetHeaderOverride()) != 0 || len(channel.GetParamOverride()) != 0 {
		return false
	}
	if channel.Models == dto.Magi2Model {
		return channel.Group == "default,standard,pro,code,internal"
	}
	_, explicit := common.GetContextKey(c, constant.ContextKeyTokenSpecificChannelId)
	return channel.Models == "" && channel.Group == "internal" && info.UserId == 1 && explicit
}
