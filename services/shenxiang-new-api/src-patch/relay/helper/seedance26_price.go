package helper

import (
	"fmt"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/dto"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
)

func seedance26TaskPrice(c *gin.Context, info *relaycommon.RelayInfo) (types.PriceData, error) {
	request, err := relaycommon.GetTaskRequest(c)
	if err != nil {
		return types.PriceData{}, err
	}
	resolution, _ := request.Metadata["resolution"].(string)
	ratio, _ := request.Metadata["ratio"].(string)
	hasVideo, _ := request.Metadata["has_video_input"].(bool)
	rate := dto.Seedance26TokenRate(info.OriginModelName, resolution, hasVideo)
	tokens := dto.Seedance26EstimateTokens(resolution, ratio, request.Duration, hasVideo)
	if rate <= 0 || tokens <= 0 {
		return types.PriceData{}, fmt.Errorf("Seedance 2.6 缺少有效的计费规格")
	}
	HandleGroupRatio(c, info)
	info.UserSetting.BillingPreference = "wallet_only"
	// Store the effective per-token quota rate in the existing async snapshot.
	quotaPerToken := rate / usdExchangeRateForBilling() * common.QuotaPerUnit / 1_000_000
	quota, clamp := common.QuotaFromFloatChecked(float64(tokens) * quotaPerToken)
	if clamp != nil || quota <= 0 {
		return types.PriceData{}, fmt.Errorf("Seedance 2.6 预估费用无效")
	}
	return types.PriceData{
		ModelPrice: -1, ModelRatio: quotaPerToken, Quota: quota,
		GroupRatioInfo: types.GroupRatioInfo{GroupRatio: 1, GroupSpecialRatio: -1},
	}, nil
}
