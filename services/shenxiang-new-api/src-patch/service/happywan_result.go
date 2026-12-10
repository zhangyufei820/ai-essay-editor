package service

import (
	"encoding/json"
	"net/url"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
)

func happyWanCompletedOutputMatches(task *model.Task, body []byte, resultURL string) bool {
	billing := task.PrivateData.BillingContext
	if billing == nil {
		return false
	}
	var result struct {
		Seconds json.RawMessage `json:"seconds"`
		Size    string          `json:"size"`
	}
	if common.Unmarshal(body, &result) != nil {
		return false
	}
	seconds, err := strconv.Atoi(strings.Trim(string(result.Seconds), "\""))
	height := dto.HappyWanOutputHeight(strings.ToUpper(strings.TrimSpace(result.Size)))
	if err != nil || seconds < 2 || seconds > 45 || height == 0 ||
		float64(seconds) != billing.OtherRatios[dto.HappyWanBillingSeconds] ||
		float64(height) != billing.OtherRatios[dto.HappyWanBillingHeight] {
		return false
	}
	parsed, err := url.Parse(resultURL)
	return err == nil && parsed.Scheme == "https" && parsed.Hostname() != "" && parsed.User == nil
}
