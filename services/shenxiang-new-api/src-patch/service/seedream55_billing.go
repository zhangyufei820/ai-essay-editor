package service

import (
	"errors"
	"net/http"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
	"github.com/shopspring/decimal"
)

const seedream55BillingKey = "seedream55_billing"
const Seedream55AcceptanceUncertainKey = "seedream55_acceptance_uncertain"
const Seedream55ReservationCheckpointedKey = "seedream55_reservation_checkpointed"
const seedream55ReservedChannelKey = "seedream55_reserved_channel"

func Seedream55TaskID(c *gin.Context) string {
	return c.GetString("playground_image_task_id")
}

func CheckpointSeedream55Reservation(c *gin.Context) error {
	if Seedream55TaskID(c) == "" {
		return nil
	}
	channelID := common.GetContextKeyInt(c, constant.ContextKeyChannelId)
	if !c.GetBool(Seedream55ReservationCheckpointedKey) || channelID <= 0 || channelID != c.GetInt(seedream55ReservedChannelKey) {
		return errors.New("image task reservation was not saved for the selected channel")
	}
	return nil
}

// UsesDeliveryBasedImageBilling identifies image tasks with durable reservations
// that are settled only after a verified result is available to the user.
func UsesDeliveryBasedImageBilling(name string) bool {
	return name == dto.Seedream55Model || dto.IsQunaImageModel(name)
}

func (s *BillingSession) reserveImageTask(c *gin.Context, quota int) *types.NewAPIError {
	info := s.relayInfo
	channelID := common.GetContextKeyInt(c, constant.ContextKeyChannelId)
	if channelID <= 0 {
		return types.NewError(errors.New("image task channel is unavailable"), types.ErrorCodeGetChannelFailed, types.ErrOptionWithSkipRetry())
	}
	tokenID := 0
	if s.shouldChargeTokenQuota() {
		tokenID = info.TokenId
	}
	quotaType, planID := 0, 0
	var holdSubscription func(*model.SubscriptionPreConsumeResult, model.SubscriptionPlanInfo) error
	if sub, ok := s.funding.(*SubscriptionFunding); ok {
		quotaType, planID = sub.quotaType, sub.targetPlanId
		holdSubscription = sub.holdReservation
	}
	err := model.ReserveImageTaskBilling(Seedream55TaskID(c), info.RequestId, info.UserId, channelID,
		quota, tokenID, s.funding.Source(), quotaType, planID, holdSubscription)
	if err != nil {
		s.funding.Close()
		if model.IsSubscriptionHardLimitError(err) {
			return subscriptionLimitAPIError(err)
		}
		if errors.Is(err, model.ErrUserQuotaInsufficient) || strings.Contains(err.Error(), "subscription quota insufficient") ||
			strings.Contains(err.Error(), "no active subscription") {
			return types.NewErrorWithStatusCode(err, types.ErrorCodeInsufficientUserQuota, http.StatusForbidden,
				types.ErrOptionWithSkipRetry(), types.ErrOptionWithNoRecordErrorLog())
		}
		return types.NewError(err, types.ErrorCodeUpdateDataError, types.ErrOptionWithSkipRetry())
	}
	s.preConsumedQuota = quota
	s.syncRelayInfo()
	c.Set(seedream55ReservedChannelKey, channelID)
	c.Set(Seedream55ReservationCheckpointedKey, true)
	return nil
}

type Seedream55Billing struct {
	Quote         dto.Seedream55Quote
	QuotaPerCNY   decimal.Decimal
	ActualOutputs int
}

func StartSeedream55Billing(c *gin.Context, quote dto.Seedream55Quote, exchange float64) *Seedream55Billing {
	bill := &Seedream55Billing{
		Quote:       quote,
		QuotaPerCNY: decimal.NewFromFloat(common.QuotaPerUnit).Div(decimal.NewFromFloat(exchange)),
	}
	c.Set(seedream55BillingKey, bill)
	return bill
}

func GetSeedream55Billing(c *gin.Context) *Seedream55Billing {
	v, _ := c.Get(seedream55BillingKey)
	bill, _ := v.(*Seedream55Billing)
	return bill
}

func (b *Seedream55Billing) Quota(outputs int) int {
	units := b.Quote.TotalUnits(outputs)
	return int(decimal.New(int64(units), -4).Mul(b.QuotaPerCNY).Round(0).IntPart())
}

func (b *Seedream55Billing) Audit(other map[string]interface{}) {
	other["image_price_version"] = "seedream55-cny-20261211"
	other["image_input_count"] = b.Quote.InputCount
	other["image_output_count"] = b.ActualOutputs
	other["image_output_cap"] = b.Quote.OutputCap
	other["image_output_tier"] = b.Quote.Tier
	other["image_input_unit_cny"] = decimal.New(dto.Seedream55InputRate, -4).String()
	other["image_output_unit_cny"] = decimal.New(int64(b.Quote.OutputRate), -4).String()
	other["image_total_cny"] = decimal.New(int64(b.Quote.TotalUnits(b.ActualOutputs)), -4).String()
	other["reserved_quota"] = b.Quota(b.Quote.OutputCap)
	other["charged_quota"] = b.Quota(b.ActualOutputs)
}
