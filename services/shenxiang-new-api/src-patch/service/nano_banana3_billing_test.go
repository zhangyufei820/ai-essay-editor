package service

import (
	"net/http/httptest"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/dto"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestNanoBanana3SettlesReservedPriceOnlyForVerifiedOutput(t *testing.T) {
	truncate(t)
	seedUser(t, 912, 100000)
	for _, route := range []struct {
		path       string
		resolution string
		quota      int
	}{
		{"/v1/images/generations", "4K", 15822},
		{"/v1/images/edits", "4K", 15822},
		{"/v1beta/models/gemini-nano-banana-3:generateContent", "4K", 15822},
		{"/v1/chat/completions", "4K", 15822},
		{"/v1/images/generations", "8K", 17329},
		{"/v1/images/edits", "8K", 17329},
		{"/v1beta/models/gemini-nano-banana-3:generateContent", "8K", 17329},
		{"/v1/chat/completions", "8K", 17329},
	} {
		t.Run(route.path+"/"+route.resolution, func(t *testing.T) {
			ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
			ctx.Request = httptest.NewRequest("POST", route.path, nil)
			billing := &missingUsageBillingRecorder{preConsumed: route.quota}
			info := &relaycommon.RelayInfo{
				OriginModelName:       dto.NanoBanana3Model,
				UserId:                912,
				StartTime:             time.Now(),
				FinalPreConsumedQuota: route.quota,
				Billing:               billing,
				BillingSource:         BillingSourceWallet,
				PriceData: types.PriceData{
					UsePrice:          true,
					QuotaToPreConsume: route.quota,
				},
				ChannelMeta: &relaycommon.ChannelMeta{},
			}

			// Gemini may return no usage object after it has rendered an image.
			// Settlement must still use the fixed quoted price for that image.
			RecordNanoBanana3ImageOutput(ctx, route.resolution, 1, 9984, 6656, "png")
			require.NoError(t, PostTextConsumeQuota(ctx, info, &dto.Usage{}, nil))
			require.Equal(t, []int{route.quota}, billing.settledQuota)
			log := getLastLog(t)
			require.Equal(t, route.quota, log.Quota)
			other := getLastLogOther(t)
			if route.resolution == "8K" {
				require.Equal(t, dto.NanoBanana3EightKPriceVersion, other["banana3_price_version"])
				require.Equal(t, float64(9984), other["image_width"])
				require.Equal(t, float64(6656), other["image_height"])
				require.Equal(t, "png", other["image_format"])
			} else {
				require.Equal(t, dto.NanoBanana3PriceVersion, other["banana3_price_version"])
				require.NotContains(t, other, "image_width")
			}
			require.Equal(t, route.resolution, other["image_resolution"])
			require.Equal(t, float64(1), other["image_output_count"])
			require.Equal(t, float64(route.quota), other["charged_quota"])
			require.Equal(t, "wallet", other["billing_source"])
			require.Equal(t, route.path, other["request_path"])
		})
	}
}
