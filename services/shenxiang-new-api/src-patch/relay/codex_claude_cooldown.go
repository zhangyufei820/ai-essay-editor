package relay

import (
	"fmt"
	"net/http"
	"time"

	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
	"github.com/samber/hot"
)

// ErrorCodeCodexClaudeRouteCooling identifies a skipped attempt, so the controller
// can try another channel without treating this as a new provider failure.
const ErrorCodeCodexClaudeRouteCooling types.ErrorCode = "upstream_route_cooling"

type claudeRouteKey struct {
	channelID int
	model     string
}

var claudeRouteCooldowns = hot.NewHotCache[claudeRouteKey, time.Time](hot.LRU, 256).Build()

func (key claudeRouteKey) cooling(now time.Time) bool {
	until, found := claudeRouteCooldowns.MustGet(key)
	return found && now.Before(until)
}

func (key claudeRouteKey) recordFailure(status int, now time.Time) {
	// A generic 500 or 429 can depend on the input or individual caller.
	// These statuses specifically signal a gateway outage or overload.
	switch status {
	case http.StatusBadGateway, http.StatusServiceUnavailable, http.StatusGatewayTimeout, 529:
		claudeRouteCooldowns.Set(key, now.Add(30*time.Second))
	}
}

func claudeRouteCoolingError(c *gin.Context, stream bool) *types.NewAPIError {
	if stream {
		helper.SetEventStreamHeaders(c)
		c.Set("responses_stream_output_tracking", true)
	}
	return types.NewOpenAIError(fmt.Errorf("upstream route in temporary cooldown"), ErrorCodeCodexClaudeRouteCooling,
		http.StatusServiceUnavailable, types.ErrOptionWithNoRecordErrorLog())
}
