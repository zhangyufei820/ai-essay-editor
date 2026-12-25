package service

import (
	"context"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
)

// The unified video status endpoint may omit usage. Only the settled, per-task
// consumption log contains the priced video units in billing_detail.vars.p.
// Never substitute estimated_tokens or the amount reserved at submission.
type seedance26Receipt struct {
	TaskID        string `json:"task_id"`
	PublicTaskID  string `json:"public_task_id"`
	UsageSource   string `json:"usage_source"`
	CallStatus    string `json:"call_status"`
	BillingStatus string `json:"billing_status"`
	LogStatus     string `json:"billing_log_status"`
	Settlement    string `json:"billing_settlement_status"`
	ActualQuota   int64  `json:"actual_quota"`
	Tier          string `json:"matched_tier"`
	Detail        struct {
		Pending bool   `json:"pending_task_settlement"`
		Tier    string `json:"matched_tier"`
		Vars    struct {
			Tokens int `json:"p"`
		} `json:"vars"`
	} `json:"billing_detail"`
}

func seedance26SettledUnits(ctx context.Context, task *model.Task, ch *model.Channel, key string) int {
	if ch == nil || ch.GetBaseURL() != dto.Seedance26BaseURL || ch.GetTag() != dto.Seedance26ChannelTag || key == "" {
		return 0
	}
	id, name := task.PrivateData.UpstreamTaskID, task.Properties.OriginModelName
	if id == "" || task.SubmitTime <= 0 || !dto.IsSeedance26Model(name) {
		return 0
	}
	params := url.Values{
		"model_name": {name}, "type": {"2"}, "page_size": {"100"},
		"start_timestamp": {strconv.FormatInt(task.SubmitTime-300, 10)},
		"end_timestamp":   {strconv.FormatInt(task.SubmitTime+60, 10)},
	}
	client := http.Client{Timeout: 10 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}}
	for page := 1; page <= 5; page++ {
		params.Set("p", strconv.Itoa(page))
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, dto.Seedance26BaseURL+"/api/log/token?"+params.Encode(), nil)
		if err != nil {
			return 0
		}
		req.Header.Set("Authorization", "Bearer "+key)
		resp, err := client.Do(req)
		if err != nil {
			return 0
		}
		data, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
		resp.Body.Close()
		var result struct {
			Success bool `json:"success"`
			Data    struct {
				Total int `json:"total"`
				Items []struct {
					Model string `json:"model_name"`
					Type  int    `json:"type"`
					Other string `json:"other"`
				} `json:"items"`
			} `json:"data"`
		}
		if err != nil || resp.StatusCode != http.StatusOK || common.Unmarshal(data, &result) != nil || !result.Success {
			return 0
		}
		for _, item := range result.Data.Items {
			var r seedance26Receipt
			if item.Type != 2 || item.Model != name || common.Unmarshal([]byte(item.Other), &r) != nil ||
				r.PublicTaskID != id || r.TaskID != id {
				continue
			}
			resolution, tier, ok := strings.Cut(r.Tier, "_")
			if !ok || (tier != "video" && tier != "no_video") || r.Detail.Tier != r.Tier ||
				dto.Seedance26TokenRate(name, resolution, tier == "video") <= 0 ||
				r.UsageSource != "task_result" || r.CallStatus != "success" || r.BillingStatus != "charged" ||
				r.LogStatus != "settled" || r.Settlement != "applied" || r.Detail.Pending || r.ActualQuota <= 0 ||
				r.Detail.Vars.Tokens <= 0 || r.Detail.Vars.Tokens > maxTaskTotalTokens {
				return 0
			}
			return r.Detail.Vars.Tokens
		}
		if len(result.Data.Items) == 0 || page*100 >= result.Data.Total {
			break
		}
	}
	return 0
}
