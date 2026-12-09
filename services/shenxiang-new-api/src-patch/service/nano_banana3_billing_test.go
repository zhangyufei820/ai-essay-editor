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
	for _, path := range []string{
		"/v1/images/generations",
		"/v1/images/edits",
		"/v1beta/models/gemini-nano-banana-3:generateContent",
		"/v1/chat/completions",
	} {
		t.Run(path, func(t *testing.T) {
			ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
			ctx.Request = httptest.NewRequest("POST", path, nil)
			billing := &missingUsageBillingRecorder{preConsumed: 15822}
			info := &relaycommon.RelayInfo{
				OriginModelName:       dto.NanoBanana3Model,
				UserId:                912,
				StartTime:             time.Now(),
				FinalPreConsumedQuota: 15822,
				Billing:               billing,
				BillingSource:         BillingSourceWallet,
				PriceData: types.PriceData{
					UsePrice:          true,
					QuotaToPreConsume: 15822,
				},
				ChannelMeta: &relaycommon.ChannelMeta{},
			}

			// Gemini may return no usage object after it has rendered an image.
			// Settlement must still use the fixed quoted price for that image.
			RecordNanoBanana3ImageOutput(ctx, "4K", 1)
			require.NoError(t, PostTextConsumeQuota(ctx, info, &dto.Usage{}, nil))
			require.Equal(t, []int{15822}, billing.settledQuota)
			log := getLastLog(t)
			require.Equal(t, 15822, log.Quota)
			other := getLastLogOther(t)
			require.Equal(t, dto.NanoBanana3PriceVersion, other["banana3_price_version"])
			require.Equal(t, "4K", other["image_resolution"])
			require.Equal(t, float64(1), other["image_output_count"])
			require.Equal(t, float64(15822), other["charged_quota"])
			require.Equal(t, "wallet", other["billing_source"])
			require.Equal(t, path, other["request_path"])
		})
	}
}
