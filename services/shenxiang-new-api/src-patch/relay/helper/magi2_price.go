package helper

import (
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/dto"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
	"github.com/shopspring/decimal"
)

func magi2TaskPrice(c *gin.Context, info *relaycommon.RelayInfo) (types.PriceData, error) {
	HandleGroupRatio(c, info)
	info.UserSetting.BillingPreference = "wallet_only"
	price := dto.Magi2OutputCNY()
	exchange := usdExchangeRateForBilling()
	return types.PriceData{
		UsePrice:       true,
		ModelPrice:     price.Div(decimal.NewFromFloat(exchange)).InexactFloat64(),
		GroupRatioInfo: types.GroupRatioInfo{GroupRatio: 1, GroupSpecialRatio: -1},
		Quota:          dto.Magi2Quota(price, exchange, common.QuotaPerUnit),
	}, nil
}
