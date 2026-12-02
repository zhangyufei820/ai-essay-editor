package relay

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/relay/channel/openai"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestCodexClaudeRouteCooldownScopeAndExpiry(t *testing.T) {
	now := time.Unix(100, 0)
	key := claudeRouteKey{channelID: 10001, model: "claude-opus-5-5"}
	t.Cleanup(func() { claudeRouteCooldowns.Delete(key) })
	for _, code := range []int{400, 401, 403, 404, 413, 429, 500, 501} {
		key.recordFailure(code, now)
		require.False(t, key.cooling(now), "status %d", code)
	}
	for _, code := range []int{502, 503, 504, 529} {
		key.recordFailure(code, now)
		require.True(t, key.cooling(now.Add(29*time.Second)))
		require.False(t, (claudeRouteKey{channelID: key.channelID + 1, model: key.model}).cooling(now))
		require.False(t, (claudeRouteKey{channelID: key.channelID, model: "claude-opus-5"}).cooling(now))
		now = now.Add(30 * time.Second)
		require.False(t, key.cooling(now))
	}
}

func TestCodexClaudeRouteCooldownConcurrent(t *testing.T) {
	now := time.Now()
	key := claudeRouteKey{channelID: 10004, model: "claude-opus-5-5"}
	t.Cleanup(func() { claudeRouteCooldowns.Delete(key) })
	var requests sync.WaitGroup
	for range 32 {
		requests.Add(1)
		go func() {
			defer requests.Done()
			key.recordFailure(http.StatusBadGateway, now)
			if !key.cooling(now) {
				t.Error("concurrent attempts lost the cooldown")
			}
		}()
	}
	requests.Wait()
}

type unavailableClaudeChat struct {
	openai.Adaptor
	attempts int
}

func (a *unavailableClaudeChat) DoRequest(_ *gin.Context, _ *relaycommon.RelayInfo, _ io.Reader) (any, error) {
	a.attempts++
	return &http.Response{StatusCode: http.StatusServiceUnavailable, Body: io.NopCloser(strings.NewReader(`{"error":{"message":"unavailable"}}`))}, nil
}

func TestCodexClaudeRouteCooldownShortCircuitsBeforeUpstream(t *testing.T) {
	const modelName = "claude-sonnet-5-5"
	const channelID = 10002
	key := claudeRouteKey{channelID: channelID, model: modelName}
	t.Cleanup(func() { claudeRouteCooldowns.Delete(key) })
	adaptor := &unavailableClaudeChat{}
	stream := true
	makeAttempt := func(protocol responsesBridgeProtocol, id int) (*gin.Context, *types.NewAPIError) {
		ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
		ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
		info := &relaycommon.RelayInfo{OriginModelName: modelName, IsStream: true, ChannelMeta: &relaycommon.ChannelMeta{ChannelId: id, UpstreamModelName: modelName}}
		req := &dto.OpenAIResponsesRequest{Model: modelName, Stream: &stream, Input: []byte(`"reply OK"`)}
		usage, apiErr := responsesViaChatCompletions(ctx, info, adaptor, req, protocol)
		require.Nil(t, usage)
		require.NotNil(t, apiErr)
		return ctx, apiErr
	}
	_, initial := makeAttempt(responsesBridgeClaudeChat, channelID)
	require.NotEqual(t, ErrorCodeCodexClaudeRouteCooling, initial.GetErrorCode())
	ctx, skipped := makeAttempt(responsesBridgeClaudeChat, channelID)
	require.Equal(t, 1, adaptor.attempts)
	require.Equal(t, ErrorCodeCodexClaudeRouteCooling, skipped.GetErrorCode())
	require.False(t, types.IsSkipRetryError(skipped))
	require.False(t, types.IsRecordErrorLog(skipped))
	require.Equal(t, "service_unavailable", skipped.ToPublicOpenAIError("").Code)
	require.True(t, skipped.IsUpstreamRelayError())
	require.True(t, ctx.GetBool("responses_stream_output_tracking"))
	require.Equal(t, "text/event-stream", ctx.Writer.Header().Get("Content-Type"))
	require.False(t, ctx.Writer.Written())
	makeAttempt(responsesBridgeChat, channelID)
	require.Equal(t, 2, adaptor.attempts)
	makeAttempt(responsesBridgeClaudeChat, channelID+1)
	require.Equal(t, 3, adaptor.attempts)
	t.Cleanup(func() { claudeRouteCooldowns.Delete(claudeRouteKey{channelID: channelID + 1, model: modelName}) })
}
