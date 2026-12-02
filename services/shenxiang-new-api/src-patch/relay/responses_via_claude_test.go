package relay

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	appconstant "github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestCodexClaudeMessagesHTTPFailure(t *testing.T) {
	for _, status := range []int{http.StatusBadRequest, http.StatusUnauthorized, http.StatusTooManyRequests, http.StatusServiceUnavailable} {
		resp := &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader("private supplier rejection"))}
		apiErr := codexClaudeHTTPError(resp)
		require.Contains(t, apiErr.Error(), fmt.Sprintf("HTTP %d", status))
		require.NotContains(t, apiErr.Error(), "private supplier rejection")
		require.Equal(t, http.StatusBadGateway, apiErr.StatusCode)
		require.Equal(t, "service_unavailable", apiErr.ToPublicOpenAIError("").Code)
	}
}

func TestCodexClaudeMessagesScopedToRegisteredChannel(t *testing.T) {
	for _, route := range model.CodexClaudeRoutes() {
		if route.Protocol != "messages" {
			continue
		}
		info := &relaycommon.RelayInfo{
			OriginModelName: route.Model, UsingGroup: route.Group, RelayMode: relayconstant.RelayModeResponses,
			ChannelMeta: &relaycommon.ChannelMeta{ApiType: appconstant.APITypeOpenAI, UpstreamModelName: route.Model},
		}
		if route.ChannelType == appconstant.ChannelTypeAnthropic {
			info.ApiType = appconstant.APITypeAnthropic
		}
		require.Equal(t, responsesBridgeClaudeMessages, responsesBridgeForChannel(info, route.ChannelTag))
		require.Equal(t, responsesBridgeNone, responsesBridgeForChannel(info, "unregistered tag"))
		info.UpstreamModelName = "mapped-to-another-model"
		require.Equal(t, responsesBridgeNone, responsesBridgeForChannel(info, route.ChannelTag))
	}
}

func TestCodexClaudeMessagesStreamPreservesToolAndCacheUsage(t *testing.T) {
	gin.SetMode(gin.TestMode)
	oldTimeout := appconstant.StreamingTimeout
	appconstant.StreamingTimeout = 30
	t.Cleanup(func() { appconstant.StreamingTimeout = oldTimeout })
	const modelName = "claude-opus-5"
	events := []string{
		`{"type":"message_start","message":{"type":"message","id":"msg_claude","role":"assistant","model":"claude-opus-5","usage":{"input_tokens":10,"output_tokens":0,"cache_read_input_tokens":30,"cache_creation_input_tokens":7,"cache_creation":{"ephemeral_5m_input_tokens":5,"ephemeral_1h_input_tokens":2}}}}`,
		`{"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_test","name":"exec_command","input":{}}}`,
		`{"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\"cmd\":"}}`,
		`{"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"\"pwd\"}"}}`,
		`{"type":"content_block_stop","index":0}`,
		`{"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":4}}`,
	}
	run := func(streamEvents []string) (*dto.Usage, *types.NewAPIError, string) {
		recorder := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(recorder)
		ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
		body := "data: " + strings.Join(streamEvents, "\n\ndata: ") + "\n\n"
		info := &relaycommon.RelayInfo{
			OriginModelName: modelName, DisablePing: true,
			ChannelMeta: &relaycommon.ChannelMeta{UpstreamModelName: modelName},
		}
		usage, apiErr := responsesChatStreamHandler(ctx, info, &http.Response{Body: io.NopCloser(strings.NewReader(body))}, &dto.OpenAIResponsesRequest{Model: modelName}, responsesBridgeClaudeMessages)
		return usage, apiErr, recorder.Body.String()
	}
	t.Run("complete", func(t *testing.T) {
		usage, apiErr, output := run(append(events, `{"type":"message_stop"}`))
		require.Nil(t, apiErr)
		require.Equal(t, dto.BillingUsageSemanticAnthropic, usage.UsageSemantic)
		require.Equal(t, 10, usage.PromptTokens)
		require.Equal(t, 4, usage.CompletionTokens)
		require.Equal(t, 30, usage.PromptTokensDetails.CachedTokens)
		require.Equal(t, 5, usage.ClaudeCacheCreation5mTokens)
		require.Equal(t, 2, usage.ClaudeCacheCreation1hTokens)
		require.Contains(t, output, `"input_tokens":47`)
		require.Contains(t, output, `"total_tokens":51`)
		require.Contains(t, output, `"call_id":"toolu_test"`)
		require.Contains(t, output, `"arguments":"{\"cmd\":\"pwd\"}"`)
		require.Contains(t, output, "event: response.completed")
	})
	t.Run("truncated", func(t *testing.T) {
		_, apiErr, output := run(append(events, "[DONE]"))
		require.NotNil(t, apiErr)
		require.NotContains(t, output, "event: response.completed")
		require.NotContains(t, output, "event: response.output_item.done")
	})
}
