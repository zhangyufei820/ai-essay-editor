package helper

import (
	"errors"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/dto"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
	"github.com/shopspring/decimal"
)

func happyWanTaskPrice(c *gin.Context, info *relaycommon.RelayInfo) (types.PriceData, error) {
	request, err := relaycommon.GetTaskRequest(c)
	if err != nil {
		return types.PriceData{}, err
	}
	rate, ok := dto.HappyWanOutputCNYPerSecond(info.OriginModelName, request.Size)
	if !ok || request.Duration < 2 || request.Duration > 45 {
		return types.PriceData{}, errors.New("HappyWan 请求档位无效")
	}
	// Resolve the actual routing group while pinning the model's price to 1×.
	HandleGroupRatio(c, info)
	info.UserSetting.BillingPreference = "wallet_only"
	price := rate.Mul(decimal.NewFromInt(int64(request.Duration)))
	exchange := usdExchangeRateForBilling()
	return types.PriceData{
		UsePrice:       true,
		ModelPrice:     price.Div(decimal.NewFromFloat(exchange)).InexactFloat64(),
		GroupRatioInfo: types.GroupRatioInfo{GroupRatio: 1, GroupSpecialRatio: -1},
		Quota:          dto.HappyWanQuota(price, exchange, common.QuotaPerUnit),
	}, nil
}
