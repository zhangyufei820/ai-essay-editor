package helper

import (
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/dto"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestFlux31PriceIsFixedAcrossRoutingGroups(t *testing.T) {
	previousExchange := operation_setting.USDExchangeRate
	previousQuota := common.QuotaPerUnit
	t.Cleanup(func() {
		operation_setting.USDExchangeRate = previousExchange
		common.QuotaPerUnit = previousQuota
	})
	operation_setting.USDExchangeRate = 7.3
	common.QuotaPerUnit = 500000
	for _, group := range []string{"default", "standard", "pro", "code", "internal"} {
		t.Run(group, func(t *testing.T) {
			ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
			info := &relaycommon.RelayInfo{OriginModelName: dto.Flux31Model, UsingGroup: group}
			price, err := ModelPriceHelper(ctx, info, 0, nil)
			require.NoError(t, err)
			require.True(t, price.UsePrice)
			require.True(t, info.ForcePreConsume)
			require.Equal(t, "wallet_only", info.UserSetting.BillingPreference)
			require.Equal(t, 1.0, price.GroupRatioInfo.GroupRatio)
			require.Equal(t, 11301, price.QuotaToPreConsume)
		})
	}
}
