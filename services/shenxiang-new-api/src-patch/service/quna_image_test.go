package service

import (
	"image"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestQunaImageFallbackMovesOneReservation(t *testing.T) {
	truncate(t)
	const owner, token, reserve = 862, 863, 8219
	seedUser(t, owner, 50000)
	seedToken(t, token, owner, "test-image", 30000)
	require.NoError(t, model.DB.Model(&model.Token{}).Where("id = ?", token).Update("expired_time", -1).Error)
	task := &model.Task{TaskID: "task_image_fallback", UserId: owner,
		Platform: constant.TaskPlatformPlaygroundImage, Status: model.TaskStatusInProgress}
	require.NoError(t, model.DB.Create(task).Error)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx.Set("playground_image_task_id", task.TaskID)
	common.SetContextKey(ctx, constant.ContextKeyChannelId, 101)
	info := &relaycommon.RelayInfo{
		UserId: owner, TokenId: token, OriginModelName: dto.QunaImage25Model,
		ChannelMeta: &relaycommon.ChannelMeta{ChannelId: 101}, ForcePreConsume: true,
	}
	info.UserSetting.BillingPreference = "wallet_only"
	require.Error(t, CheckpointQunaImageReservation(ctx, info))
	require.Nil(t, PreConsumeBilling(ctx, reserve, info))
	for _, id := range []int{101, 102, 103} {
		info.ChannelId = id
		common.SetContextKey(ctx, constant.ContextKeyChannelId, id)
		require.NoError(t, CheckpointQunaImageReservation(ctx, info))
		require.NoError(t, model.DB.First(task, task.ID).Error)
		require.Equal(t, id, task.ChannelId)
		require.Equal(t, reserve, task.Quota)
		require.Equal(t, 50000-reserve, getUserQuota(t, owner))
		require.Equal(t, 30000-reserve, getTokenRemainQuota(t, token))
	}
	require.NoError(t, model.DB.Model(task).Update("status", model.TaskStatusFailure).Error)
	info.ChannelId = 104
	require.Error(t, CheckpointQunaImageReservation(ctx, info))
}

func TestQunaImageWalletConsumesVerifiedResultOnce(t *testing.T) {
	truncate(t)
	const owner, reserve = 871, 8219
	seedUser(t, owner, 50000)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx.Request = httptest.NewRequest("POST", "/v1/images/edits", nil)
	info := &relaycommon.RelayInfo{
		UserId: owner, OriginModelName: dto.QunaImage26Model, IsPlayground: true, StartTime: time.Now(),
		UsingGroup: "default", ForcePreConsume: true, ChannelMeta: &relaycommon.ChannelMeta{},
		PriceData: types.PriceData{UsePrice: true, QuotaToPreConsume: reserve, GroupRatioInfo: types.GroupRatioInfo{GroupRatio: 1}},
	}
	info.UserSetting.BillingPreference = "wallet_only"
	require.Nil(t, PreConsumeBilling(ctx, reserve, info))
	RecordQunaImageOutput(ctx, image.Pt(2048, 1152))
	require.NoError(t, PostTextConsumeQuota(ctx, info, &dto.Usage{CostCNY: 99}, nil))
	info.Billing.Refund(ctx)
	require.Equal(t, 50000-reserve, getUserQuota(t, owner))
	require.Equal(t, reserve, getLastLog(t).Quota)
	other := getLastLogOther(t)
	require.Equal(t, "special-image-cny-v1", other["image_price_version"])
	require.Equal(t, 0.12, other["image_total_cny"])
	require.Equal(t, float64(reserve), other["charged_quota"])
	require.Equal(t, float64(2048), other["image_width"])
	require.Equal(t, float64(1152), other["image_height"])
	require.Equal(t, "wallet", other["billing_source"])
	require.Equal(t, "/v1/images/edits", other["request_path"])
	require.Nil(t, PreConsumeBilling(ctx, reserve, info))
	require.Equal(t, 50000-2*reserve, getUserQuota(t, owner))
	info.Billing.Refund(ctx)
	info.Billing.Refund(ctx)
	require.Eventually(t, func() bool { return getUserQuota(t, owner) == 50000-reserve }, time.Second, 10*time.Millisecond)
}
