package service

import (
	"image"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/dto"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestFlux31SettlesOnlyAfterVerifiedOutput(t *testing.T) {
	const quota = 11301
	truncate(t)
	seedUser(t, 912, 100000)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx.Request = httptest.NewRequest("POST", "/v1/images/generations", nil)
	billing := &missingUsageBillingRecorder{preConsumed: quota}
	info := &relaycommon.RelayInfo{
		OriginModelName:       dto.Flux31Model,
		UserId:                912,
		StartTime:             time.Now(),
		FinalPreConsumedQuota: quota,
		Billing:               billing,
		BillingSource:         BillingSourceWallet,
		PriceData: types.PriceData{
			UsePrice:          true,
			QuotaToPreConsume: quota,
			GroupRatioInfo:    types.GroupRatioInfo{GroupRatio: 1, GroupSpecialRatio: -1},
		},
		ChannelMeta: &relaycommon.ChannelMeta{},
	}
	RecordFlux31ImageOutput(ctx, image.Pt(1536, 1024))
	require.NoError(t, PostTextConsumeQuota(ctx, info, &dto.Usage{}, nil))
	require.Equal(t, []int{quota}, billing.settledQuota)
	require.Equal(t, quota, getLastLog(t).Quota)
	other := getLastLogOther(t)
	require.Equal(t, dto.Flux31PriceVersion, other["flux31_price_version"])
	require.Equal(t, float64(1536), other["image_width"])
	require.Equal(t, float64(1024), other["image_height"])
	require.Equal(t, "wallet", other["billing_source"])
	require.Equal(t, "/v1/images/generations", other["request_path"])
	require.Equal(t, float64(1), other["group_ratio"])
	require.Equal(t, float64(quota), other["charged_quota"])
}
