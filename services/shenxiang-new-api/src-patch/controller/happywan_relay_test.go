package controller

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestHappyWanAndMagi2InitialChannelRetainsRouteConfiguration(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	oldDB := model.DB
	model.DB = db
	t.Cleanup(func() {
		model.DB = oldDB
		require.NoError(t, sqlDB.Close())
	})
	require.NoError(t, db.AutoMigrate(&model.Channel{}))

	routes := []struct {
		model, tag, baseURL string
		allowed             func(*gin.Context, *relaycommon.RelayInfo, *model.Channel) bool
	}{
		{dto.HappyWanModel, dto.HappyWanChannelTag(dto.HappyWanModel), dto.HappyWanBaseURL, isHappyWanVideoRoute},
		{dto.HappyWanPrimeModel, dto.HappyWanChannelTag(dto.HappyWanPrimeModel), dto.HappyWanBaseURL, isHappyWanVideoRoute},
		{dto.Magi2Model, dto.Magi2ChannelTag, dto.Magi2BaseURL, isMagi2VideoRoute},
	}
	for _, route := range routes {
		t.Run(route.model, func(t *testing.T) {
			channel := &model.Channel{
				Type: constant.ChannelTypeSora, Status: common.ChannelStatusEnabled,
				Tag: &route.tag, BaseURL: &route.baseURL, ModelMapping: common.GetPointer("{}"), Group: "internal",
			}
			require.NoError(t, db.Create(channel).Error)
			ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
			ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/videos", nil)
			ctx.Set("channel_id", channel.Id)
			ctx.Set("channel_type", channel.Type)
			common.SetContextKey(ctx, constant.ContextKeyTokenSpecificChannelId, strconv.Itoa(channel.Id))
			info := &relaycommon.RelayInfo{OriginModelName: route.model, UserId: 1}
			selected, lookupErr := getChannel(ctx, info, &service.RetryParam{Retry: common.GetPointer(0)})
			require.Nil(t, lookupErr)
			require.True(t, route.allowed(ctx, info, selected))
			info.UserId = 2
			require.False(t, route.allowed(ctx, info, selected))
		})
	}
}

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
