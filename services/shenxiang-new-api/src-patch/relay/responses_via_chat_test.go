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
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestResponsesChatCompatPreservesToolCallRoundTripInput(t *testing.T) {
	request := &dto.OpenAIResponsesRequest{
		Model: "gpt-5.6-sol",
		Input: json.RawMessage(`[
			{"role":"user","content":[{"type":"input_text","text":"Look up Paris"}]},
			{"type":"function_call","call_id":"call_lookup","name":"lookup","arguments":"{\"city\":\"Paris\"}"},
			{"type":"function_call_output","call_id":"call_lookup","output":"sunny"}
		]`),
	}

	chatRequest, err := service.ResponsesRequestToChatCompletionsRequest(request)
	require.NoError(t, err)
	require.Len(t, chatRequest.Messages, 3)
	require.Equal(t, "assistant", chatRequest.Messages[1].Role)
	require.Equal(t, "call_lookup", chatRequest.Messages[1].ParseToolCalls()[0].ID)
	require.Equal(t, "lookup", chatRequest.Messages[1].ParseToolCalls()[0].Function.Name)
	require.Equal(t, "tool", chatRequest.Messages[2].Role)
	require.Equal(t, "call_lookup", chatRequest.Messages[2].ToolCallId)
	require.Equal(t, "sunny", chatRequest.Messages[2].Content)
}

func TestResponsesChatCompatIsScopedToDiscountChannel42(t *testing.T) {
	base := relaycommon.RelayInfo{
		RelayMode:  relayconstant.RelayModeResponses,
		UsingGroup: service.DiscountPricingGroupName,
		ChannelMeta: &relaycommon.ChannelMeta{
			ChannelId: 42,
			ApiType:   appconstant.APITypeOpenAI,
		},
	}
	require.Equal(t, responsesBridgeChat, responsesBridgeForChannel(&base, ""))

	tests := []struct {
		name   string
		mutate func(*relaycommon.RelayInfo)
	}{
		{"other channel", func(info *relaycommon.RelayInfo) { info.ChannelId = 28 }},
		{"other group", func(info *relaycommon.RelayInfo) { info.UsingGroup = "plus" }},
		{"compact endpoint", func(info *relaycommon.RelayInfo) { info.RelayMode = relayconstant.RelayModeResponsesCompact }},
		{"other api type", func(info *relaycommon.RelayInfo) { info.ApiType = appconstant.APITypeCodex }},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			info := base
			meta := *base.ChannelMeta
			info.ChannelMeta = &meta
			test.mutate(&info)
			require.Equal(t, responsesBridgeNone, responsesBridgeForChannel(&info, ""))
		})
	}
}

func TestResponsesChatStreamHandlerEmitsFunctionCallEvents(t *testing.T) {
	gin.SetMode(gin.TestMode)
	oldTimeout := appconstant.StreamingTimeout
	appconstant.StreamingTimeout = 30
	t.Cleanup(func() { appconstant.StreamingTimeout = oldTimeout })
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)

	body := strings.Join([]string{
		`data: {"id":"chatcmpl-tool","object":"chat.completion.chunk","created":1,"model":"gpt-5.6-sol","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_lookup","type":"function","function":{"name":"lookup","arguments":"{\"city\":"}}]},"finish_reason":null}]}`,
		`data: {"id":"chatcmpl-tool","object":"chat.completion.chunk","created":1,"model":"gpt-5.6-sol","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\"Paris\"}"}}]},"finish_reason":null}]}`,
		`data: {"id":"chatcmpl-tool","object":"chat.completion.chunk","created":1,"model":"gpt-5.6-sol","choices":[],"usage":{"prompt_tokens":5,"completion_tokens":3,"total_tokens":8}}`,
		`data: [DONE]`,
		"",
	}, "\n")
	response := &http.Response{
		StatusCode: http.StatusOK,
		Header:     make(http.Header),
		Body:       io.NopCloser(strings.NewReader(body)),
	}
	info := &relaycommon.RelayInfo{
		OriginModelName: "gpt-5.6-sol",
		RelayMode:       relayconstant.RelayModeResponses,
		DisablePing:     true,
		ChannelMeta: &relaycommon.ChannelMeta{
			UpstreamModelName: "gpt-5.6-sol",
		},
	}

	usage, apiErr := responsesChatStreamHandler(ctx, info, response, &dto.OpenAIResponsesRequest{Model: "gpt-5.6-sol"}, responsesBridgeChat)
	require.Nil(t, apiErr)
	require.Equal(t, 8, usage.TotalTokens)
	output := recorder.Body.String()
	require.Contains(t, output, "event: response.function_call_arguments.delta")
	require.Contains(t, output, "event: response.function_call_arguments.done")
	require.Contains(t, output, `"arguments":"{\"city\":\"Paris\"}"`)
	require.Contains(t, output, `"call_id":"call_lookup"`)
	require.Contains(t, output, `"name":"lookup"`)
	require.Contains(t, output, "event: response.completed")
	require.NotContains(t, output, "event: response.output_text.delta")
	require.True(t, ctx.GetBool("response_stream_output_sent"))
}

func TestCodexAutoSonnetChatRoute(t *testing.T) {
	route, ok := model.CodexClaudeRouteForModel(model.CodexAutoSonnetModelName)
	require.True(t, ok)
	info := &relaycommon.RelayInfo{
		OriginModelName: model.CodexAutoSonnetModelName, RelayMode: relayconstant.RelayModeResponses,
		UsingGroup:  service.ClaudeKiroStablePricingGroupName,
		ChannelMeta: &relaycommon.ChannelMeta{ApiType: appconstant.APITypeOpenAI, UpstreamModelName: model.CodexAutoSonnetModelName},
	}
	require.Equal(t, responsesBridgeClaudeChat, responsesBridgeForChannel(info, route.ChannelTag))
	require.Equal(t, responsesBridgeNone, responsesBridgeForChannel(info, "some-other-tag"))
	info.UpstreamModelName = "other"
	require.Equal(t, responsesBridgeNone, responsesBridgeForChannel(info, route.ChannelTag))
	info.UpstreamModelName = info.OriginModelName
	info.UsingGroup = service.DiscountPricingGroupName
	require.Equal(t, responsesBridgeNone, responsesBridgeForChannel(info, route.ChannelTag))
}

func TestCodexClaudeChatTools(t *testing.T) {
	req := &dto.OpenAIResponsesRequest{Model: model.CodexAutoSonnetModelName, Input: json.RawMessage(`[{"type":"message","role":"developer","content":[{"type":"input_text","text":"fixture"}]},{"type":"function_call","name":"exec_command","call_id":"abc","arguments":"{}"},{"type":"function_call_output","call_id":"abc","output":"result"}]`), Tools: json.RawMessage(`[{"type":"function","name":"exec_command","parameters":{"type":"object"}},{"type":"namespace","name":"multi_agent_v1","tools":[]}]`), ToolChoice: json.RawMessage(`"auto"`)}
	chat, err := service.ResponsesRequestToChatCompletionsRequest(req)
	require.NoError(t, err)
	require.NoError(t, prepareClaudeChatRequest(chat))
	require.Len(t, chat.Tools, 1)
	require.Equal(t, "exec_command", chat.Tools[0].Function.Name)
	require.Equal(t, "system", chat.Messages[0].Role)
	require.Equal(t, "abc", chat.Messages[2].ToolCallId)
	require.Equal(t, "result", chat.Messages[2].Content)
	req.ToolChoice = json.RawMessage(`{"type":"function","name":"exec_command"}`)
	chat, err = service.ResponsesRequestToChatCompletionsRequest(req)
	require.NoError(t, err)
	require.NoError(t, prepareClaudeChatRequest(chat))
	require.Equal(t, map[string]any{"type": "function", "function": map[string]any{"name": "exec_command"}}, chat.ToolChoice)
	req.Tools = json.RawMessage(`[{"type":"web_search"}]`)
	req.ToolChoice = json.RawMessage(`"required"`)
	chat, err = service.ResponsesRequestToChatCompletionsRequest(req)
	require.NoError(t, err)
	require.Error(t, prepareClaudeChatRequest(chat))
}

func TestCodexClaudeRejectsTruncatedToolCall(t *testing.T) {
	gin.SetMode(gin.TestMode)
	old := appconstant.StreamingTimeout
	appconstant.StreamingTimeout = 30
	t.Cleanup(func() { appconstant.StreamingTimeout = old })
	for _, last := range []string{"", "data: [DONE]\n\n", `data: {"error":{"message":"private supplier error"}}` + "\n\ndata: [DONE]\n\n"} {
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
		body := `data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"exec_command","arguments":"{"}}]}}]}` + "\n\n" + last
		info := &relaycommon.RelayInfo{OriginModelName: model.CodexAutoSonnetModelName, DisablePing: true, ChannelMeta: &relaycommon.ChannelMeta{UpstreamModelName: model.CodexAutoSonnetModelName}}
		_, e := responsesChatStreamHandler(c, info, &http.Response{Body: io.NopCloser(strings.NewReader(body))}, &dto.OpenAIResponsesRequest{}, responsesBridgeClaudeChat)
		require.NotNil(t, e)
		require.NotContains(t, recorder.Body.String(), "event: response.completed")
		require.NotContains(t, recorder.Body.String(), "event: response.output_item.done")
		require.NotContains(t, recorder.Body.String(), "private supplier")
	}
}
