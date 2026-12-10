package controller

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestHappyWanRequiresDedicatedPublishedOrAdminStagedRoute(t *testing.T) {
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/videos", nil)
	info := &relaycommon.RelayInfo{OriginModelName: dto.HappyWanModel, UserId: 1}
	channel := &model.Channel{
		Type: constant.ChannelTypeSora, Status: common.ChannelStatusEnabled,
		Tag: common.GetPointer(dto.HappyWanChannelTag(dto.HappyWanModel)), BaseURL: common.GetPointer(dto.HappyWanBaseURL),
		ModelMapping: common.GetPointer("{}"), Group: "internal",
	}
	require.False(t, isHappyWanVideoRoute(c, info, channel))
	common.SetContextKey(c, constant.ContextKeyTokenSpecificChannelId, "101")
	require.True(t, isHappyWanVideoRoute(c, info, channel))
	info.UserId = 2
	require.False(t, isHappyWanVideoRoute(c, info, channel))
	channel.Models = dto.HappyWanModel
	channel.Group = "default,standard,pro,code,internal"
	require.True(t, isHappyWanVideoRoute(c, info, channel))
	channel.Tag = common.GetPointer(dto.HappyWanChannelTag(dto.HappyWanPrimeModel))
	require.False(t, isHappyWanVideoRoute(c, info, channel))
}
