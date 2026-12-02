package relay

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	appconstant "github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/relay/channel/claude"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestCodexClaudeSignedThinkingContinuation(t *testing.T) {
	const modelName = "claude-opus-5-5"
	const callID = "tool_mock"
	info := &relaycommon.RelayInfo{UserId: 12, OriginModelName: modelName, DisablePing: true, ChannelMeta: &relaycommon.ChannelMeta{ChannelId: 15, UpstreamModelName: modelName}}
	old := appconstant.StreamingTimeout
	appconstant.StreamingTimeout = 20
	t.Cleanup(func() { appconstant.StreamingTimeout = old })
	rec := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(rec)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
	frame := func(source []string) *http.Response {
		return &http.Response{Body: io.NopCloser(strings.NewReader("data: " + strings.Join(source, "\n\ndata: ") + "\n\n"))}
	}
	reply := []string{
		`{"type":"message_start","message":{"id":"msg","role":"assistant","usage":{"input_tokens":6,"output_tokens":0}}}`,
		`{"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}`,
		`{"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"displayed summary"}}`,
		`{"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"signed-"}}`,
		`{"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"one"}}`,
		`{"type":"content_block_stop","index":0}`,
		`{"type":"content_block_start","index":1,"content_block":{"type":"redacted_thinking","data":"private-redacted"}}`,
		`{"type":"content_block_stop","index":1}`,
		`{"type":"content_block_start","index":2,"content_block":{"type":"text","text":""}}`,
		`{"type":"content_block_delta","index":2,"delta":{"type":"text_delta","text":"Checking now."}}`,
		`{"type":"content_block_stop","index":2}`,
		`{"type":"content_block_start","index":3,"content_block":{"type":"tool_use","id":"tool_mock","name":"inspect","input":{}}}`,
		`{"type":"content_block_delta","index":3,"delta":{"type":"input_json_delta","partial_json":"{}"}}`,
		`{"type":"content_block_stop","index":3}`,
		`{"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":18}}`,
		`{"type":"message_stop"}`,
	}
	_, apiErr := responsesChatStreamHandler(ctx, info, frame(reply), &dto.OpenAIResponsesRequest{Model: modelName}, responsesBridgeClaudeMessages)
	require.Nil(t, apiErr)
	wire := rec.Body.String()
	require.NotContains(t, wire, "private-redacted")
	require.NotContains(t, wire, "signed-one")
	var opaque string
	var done, complete []dto.ResponsesOutput
	for _, line := range strings.Split(wire, "\n") {
		raw, ok := strings.CutPrefix(line, "data: ")
		if !ok {
			continue
		}
		var ev dto.ResponsesStreamResponse
		require.NoError(t, json.Unmarshal([]byte(raw), &ev))
		if ev.Type == "response.output_item.done" {
			done = append(done, *ev.Item)
		}
		if ev.Type == "response.output_item.done" && ev.Item != nil && ev.Item.Type == "reasoning" {
			opaque = ev.Item.EncryptedContent
		}
		if ev.Type == "response.completed" {
			complete = ev.Response.Output
		}
	}
	require.NotEmpty(t, opaque)
	require.Len(t, complete, 3)
	require.Equal(t, complete, done)
	require.Equal(t, opaque, complete[0].EncryptedContent)
	history := func(encrypted string, laterUser bool) *dto.ClaudeRequest {
		items := []any{map[string]any{"role": "user", "content": "use a tool"}, map[string]any{"type": "reasoning", "encrypted_content": encrypted}, done[1], done[2], map[string]any{"type": "function_call_output", "call_id": callID, "output": "42"}}
		if laterUser {
			items = append(items, map[string]any{"role": "user", "content": "next turn"})
		}
		raw, err := json.Marshal(items)
		require.NoError(t, err)
		clean, states, err := claudeReasoningInput(&dto.OpenAIResponsesRequest{Model: modelName, Input: raw})
		require.NoError(t, err)
		req, err := service.ResponsesRequestToChatCompletionsRequest(clean)
		require.NoError(t, err)
		native, err := (&claude.Adaptor{}).ConvertOpenAIRequest(ctx, info, req)
		require.NoError(t, err)
		r := native.(*dto.ClaudeRequest)
		r.Thinking = &dto.Thinking{Type: "adaptive"}
		r.OutputConfig = json.RawMessage(`{"effort":"medium"}`)
		restoreClaudeThinking(r, info, states)
		return r
	}
	r := history(opaque, false)
	require.NotNil(t, r.Thinking)
	require.Len(t, r.Messages, 3)
	blocks, err := r.Messages[1].ParseContent()
	require.NoError(t, err)
	require.Len(t, blocks, 4)
	require.Equal(t, "displayed summary", *blocks[0].Thinking)
	require.Equal(t, "signed-one", blocks[0].Signature)
	require.Equal(t, "private-redacted", blocks[1].Data)
	require.Equal(t, "Checking now.", blocks[2].GetText())
	require.Equal(t, callID, blocks[3].Id)
	for _, v := range []string{"", "other-provider-opaque", opaque + "a", thinkingEnvelopePrefix + strings.Repeat("x", 2*maxThinkingStateBytes)} {
		legacy := history(v, false)
		require.Nil(t, legacy.Thinking)
		require.Nil(t, legacy.OutputConfig)
		require.NotNil(t, history(v, true).Thinking)
	}
	info.ChannelId++
	require.Nil(t, history(opaque, false).Thinking)
	info.ChannelId--
	info.UserId++
	require.Nil(t, history(opaque, false).Thinking)
	info.UserId--
	require.Nil(t, openClaudeState(info, "different-tool", opaque))

	t.Run("nonstream", func(t *testing.T) {
		rec := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(rec)
		ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
		message := `{"type":"message","id":"msg","model":"claude-opus-5-5","content":[{"type":"thinking","thinking":"","signature":"private-token"},{"type":"tool_use","id":"tool_mock","name":"inspect","input":{}}],"stop_reason":"tool_use","usage":{"input_tokens":1,"output_tokens":1}}`
		_, err := responsesChatHandler(ctx, info, &http.Response{Body: io.NopCloser(strings.NewReader(message))}, &dto.OpenAIResponsesRequest{Model: modelName}, responsesBridgeClaudeMessages)
		require.Nil(t, err)
		var resp dto.OpenAIResponsesResponse
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &resp))
		require.Equal(t, "reasoning", resp.Output[0].Type)
		require.NotContains(t, rec.Body.String(), "private-token")
		b := openClaudeState(info, callID, resp.Output[0].EncryptedContent)
		require.NotNil(t, b)
		require.Equal(t, "private-token", b.Blocks[0].Signature)
	})
}
