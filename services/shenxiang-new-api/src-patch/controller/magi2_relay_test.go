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

func TestMagi2VideoRouteRequiresExactPublishedOrAdminStagedChannel(t *testing.T) {
	gin.SetMode(gin.TestMode)
	routes := []struct {
		name    string
		channel model.Channel
		userID  int
		staged  bool
		want    bool
	}{
		{name: "published", channel: model.Channel{Type: constant.ChannelTypeSora, Status: common.ChannelStatusEnabled, Tag: common.GetPointer(dto.Magi2ChannelTag), BaseURL: common.GetPointer(dto.Magi2BaseURL), ModelMapping: common.GetPointer("{}"), Models: dto.Magi2Model, Group: "default,standard,pro,code,internal"}, want: true},
		{name: "public header override rejected", channel: model.Channel{Type: constant.ChannelTypeSora, Status: common.ChannelStatusEnabled, Tag: common.GetPointer(dto.Magi2ChannelTag), BaseURL: common.GetPointer(dto.Magi2BaseURL), ModelMapping: common.GetPointer("{}"), Models: dto.Magi2Model, Group: "default,standard,pro,code,internal", HeaderOverride: common.GetPointer(`{"x-test":"override"}`)}, want: false},
		{name: "staged admin", channel: model.Channel{Type: constant.ChannelTypeSora, Status: common.ChannelStatusEnabled, Tag: common.GetPointer(dto.Magi2ChannelTag), BaseURL: common.GetPointer(dto.Magi2BaseURL), ModelMapping: common.GetPointer("{}"), Models: "", Group: "internal"}, userID: 1, staged: true, want: true},
		{name: "staged non admin rejected", channel: model.Channel{Type: constant.ChannelTypeSora, Status: common.ChannelStatusEnabled, Tag: common.GetPointer(dto.Magi2ChannelTag), BaseURL: common.GetPointer(dto.Magi2BaseURL), ModelMapping: common.GetPointer("{}"), Models: "", Group: "internal"}, userID: 2, staged: true, want: false},
	}
	for _, test := range routes {
		t.Run(test.name, func(t *testing.T) {
			ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
			ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/videos", nil)
			if test.staged {
				common.SetContextKey(ctx, constant.ContextKeyTokenSpecificChannelId, "92")
			}
			info := &relaycommon.RelayInfo{UserId: test.userID}
			require.Equal(t, test.want, isMagi2VideoRoute(ctx, info, &test.channel))
		})
	}
}
