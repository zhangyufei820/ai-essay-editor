package helper

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	settingconfig "github.com/QuantumNous/new-api/setting/config"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestZwacaGeminiMarketplacePricingUsesCNYAcrossGroups(t *testing.T) {
	originalModes, _ := json.Marshal(billing_setting.GetBillingModeCopy())
	originalExprs, _ := json.Marshal(billing_setting.GetBillingExprCopy())
	oldGroups := ratio_setting.GroupRatio2JSONString()
	oldSpecial := ratio_setting.GroupGroupRatio2JSONString()
	t.Cleanup(func() {
		require.NoError(t, settingconfig.GlobalConfig.LoadFromDB(map[string]string{
			"billing_setting.billing_mode": string(originalModes),
			"billing_setting.billing_expr": string(originalExprs),
		}))
		require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(oldGroups))
		require.NoError(t, ratio_setting.UpdateGroupGroupRatioByJSONString(oldSpecial))
	})
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1,"discount":0.25,"plus":0.5,"special":0.06,"custom":3}`))
	require.NoError(t, ratio_setting.UpdateGroupGroupRatioByJSONString(`{"vip":{"default":0.3,"custom":0.01}}`))

	const exchangeRate = 7.3
	prices := []struct {
		model                      string
		input, output, write, read float64
	}{
		{"gemini-4-neon", 2.34, 11.70, 2.34, 0.117},
		{"gemini-4-argon", 1.56, 7.80, 1.56, 0.078},
		{"gemini-4-hydrogen", 1.17, 5.85, 1.17, 0.0624},
		{"gemini-3.8-flash", 0.585, 2.925, 0, 0.0624},
		{"gemini-3.7-flash", 0.585, 2.925, 0, 0.0624},
		{"gemini-3.6-flash", 0.585, 2.925, 0, 0.0624},
	}
	modes := make(map[string]string, len(prices))
	expressions := make(map[string]string, len(prices))
	for _, price := range prices {
		modes[price.model] = billing_setting.BillingModeTieredExpr
		expressions[price.model] = fmt.Sprintf(`tier("base", p * %.12f + c * %.12f + cr * %.12f + cc * %.12f + cc1h * %.12f)`,
			price.input/exchangeRate, price.output/exchangeRate, price.read/exchangeRate, price.write/exchangeRate, price.write/exchangeRate)
	}
	modesJSON, err := json.Marshal(modes)
	require.NoError(t, err)
	expressionsJSON, err := json.Marshal(expressions)
	require.NoError(t, err)
	require.NoError(t, settingconfig.GlobalConfig.LoadFromDB(map[string]string{
		"billing_setting.billing_mode": string(modesJSON),
		"billing_setting.billing_expr": string(expressionsJSON),
	}))

	for _, price := range prices {
		t.Run(price.model, func(t *testing.T) {
			for _, group := range []string{"default", "discount", "plus", "special", "custom"} {
				ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
				ctx.Set("auto_group", group)
				info := &relaycommon.RelayInfo{OriginModelName: price.model, UsingGroup: "auto", UserGroup: "vip"}
				data, err := ModelPriceHelper(ctx, info, 100_000, &types.TokenCountMeta{MaxTokens: 10_000})
				require.NoError(t, err)
				require.Equal(t, group, info.UsingGroup)
				require.Equal(t, 1.0, data.GroupRatioInfo.GroupRatio)
				require.False(t, data.GroupRatioInfo.HasSpecialRatio)

				usage := &dto.Usage{
					PromptTokens:                100_000,
					CompletionTokens:            10_000,
					PromptTokensDetails:         dto.InputTokenDetails{CachedTokens: 20_000, CacheWriteTokens: 30_000},
					ClaudeCacheCreation1hTokens: 10_000,
				}
				params := service.BuildTieredTokenParams(usage, false, billingexpr.UsedVars(expressions[price.model]))
				require.Equal(t, 50_000.0, params.P)
				require.Equal(t, 20_000.0, params.CC)
				require.Equal(t, 10_000.0, params.CC1h)
				ok, quota, _ := service.TryTieredSettle(info, params)
				require.True(t, ok)
				expected := (50_000*price.input + 10_000*price.output + 30_000*price.write + 20_000*price.read) / 1_000_000
				require.InDelta(t, expected, float64(quota)/common.QuotaPerUnit*exchangeRate, exchangeRate/common.QuotaPerUnit, group)
			}
		})
	}

	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	otherModel := &relaycommon.RelayInfo{OriginModelName: "gemini-4-carbon", UsingGroup: "custom", UserGroup: "vip"}
	require.Equal(t, 0.01, HandleGroupRatio(ctx, otherModel).GroupRatio)
}
