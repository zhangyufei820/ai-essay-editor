package relay

import (
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	appconstant "github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relay/channel"
	"github.com/QuantumNous/new-api/relay/channel/claude"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/types"

	"github.com/gin-gonic/gin"
)

type responsesBridgeProtocol int

const (
	responsesBridgeNone responsesBridgeProtocol = iota
	responsesBridgeChat
	responsesBridgeClaudeChat
	responsesBridgeClaudeMessages
	responsesBridgeZwacaHydrogen
)

const zwacaHydrogenModel = "gemini-4-hydrogen"

func responsesBridgeForChannel(info *relaycommon.RelayInfo, channelTag string) responsesBridgeProtocol {
	if info == nil || info.ChannelMeta == nil || info.RelayMode != relayconstant.RelayModeResponses {
		return responsesBridgeNone
	}
	if info.ApiType == appconstant.APITypeOpenAI && info.ChannelId == 42 && strings.TrimSpace(info.UsingGroup) == service.DiscountPricingGroupName {
		return responsesBridgeChat
	}
	if info.OriginModelName != info.UpstreamModelName {
		return responsesBridgeNone
	}
	if info.ApiType == appconstant.APITypeOpenAI && info.OriginModelName == zwacaHydrogenModel &&
		channelTag == "xingren-zwaca-gemini-4-hydrogen" {
		return responsesBridgeZwacaHydrogen
	}
	if info.ApiType == appconstant.APITypeOpenAI && model.IsCodexClaudeChatChannel(info.UsingGroup, info.OriginModelName, channelTag) {
		return responsesBridgeClaudeChat
	}
	if (info.ApiType == appconstant.APITypeOpenAI || info.ApiType == appconstant.APITypeAnthropic) &&
		model.IsCodexClaudeMessagesChannel(info.UsingGroup, info.OriginModelName, channelTag) {
		return responsesBridgeClaudeMessages
	}
	return responsesBridgeNone
}

func responsesViaChatCompletions(c *gin.Context, info *relaycommon.RelayInfo, adaptor channel.Adaptor, request *dto.OpenAIResponsesRequest, protocol responsesBridgeProtocol) (*dto.Usage, *types.NewAPIError) {
	var states map[string]string
	if protocol == responsesBridgeClaudeMessages {
		var err error
		request, states, err = claudeReasoningInput(request)
		if err != nil {
			return nil, types.NewErrorWithStatusCode(fmt.Errorf("invalid Responses reasoning history"), types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
		}
	}
	chatReq, err := service.ResponsesRequestToChatCompletionsRequest(request)
	if err != nil {
		return nil, types.NewError(err, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
	}
	if protocol != responsesBridgeChat {
		if err := prepareFunctionOnlyChatRequest(chatReq); err != nil {
			return nil, types.NewErrorWithStatusCode(err, types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
		}
	}
	if protocol == responsesBridgeZwacaHydrogen && chatReq.ReasoningEffort == "" {
		chatReq.ReasoningEffort = "low"
	}
	applySystemPromptIfNeeded(c, info, chatReq)

	var convertedRequest any
	if protocol == responsesBridgeClaudeMessages {
		// The verified type-1 routes also expose a native Anthropic endpoint.
		adaptor = &claude.Adaptor{}
		if len(request.ParallelToolCalls) != 0 {
			if err := json.Unmarshal(request.ParallelToolCalls, &chatReq.ParallelTooCalls); err != nil {
				return nil, types.NewErrorWithStatusCode(fmt.Errorf("invalid parallel_tool_calls"), types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
			}
		}
		convertedRequest, err = adaptor.ConvertOpenAIRequest(c, info, chatReq)
		if err == nil {
			native, ok := convertedRequest.(*dto.ClaudeRequest)
			if !ok {
				return nil, codexClaudeBadResponse("unexpected Claude request format")
			}
			claude.ApplyCodexReasoningEffort(native, chatReq.ReasoningEffort)
			restoreClaudeThinking(native, info, states)
		}
	} else {
		if chatReq.Stream != nil && *chatReq.Stream && chatReq.StreamOptions == nil {
			chatReq.StreamOptions = &dto.StreamOptions{IncludeUsage: true}
		}
		convertedRequest, err = adaptor.ConvertOpenAIRequest(c, info, chatReq)
	}
	if err != nil {
		return nil, types.NewError(err, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
	}
	relaycommon.AppendRequestConversionFromRequest(info, convertedRequest)

	jsonData, err := common.Marshal(convertedRequest)
	if err != nil {
		return nil, types.NewError(err, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
	}
	jsonData, err = relaycommon.RemoveDisabledFields(jsonData, info.ChannelOtherSettings, info.ChannelSetting.PassThroughBodyEnabled)
	if err != nil {
		return nil, types.NewError(err, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
	}
	if len(info.ParamOverride) > 0 {
		jsonData, err = relaycommon.ApplyParamOverrideWithRelayInfo(jsonData, info)
		if err != nil {
			return nil, newAPIErrorFromParamOverride(err)
		}
	}

	body, size, closer, err := relaycommon.NewOutboundJSONBody(jsonData)
	if err != nil {
		return nil, types.NewError(err, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
	}
	defer closer.Close()
	info.UpstreamRequestBodySize = size

	savedRelayMode := info.RelayMode
	savedRequestURLPath := info.RequestURLPath
	savedIsStream := info.IsStream
	defer func() {
		info.RelayMode = savedRelayMode
		info.RequestURLPath = savedRequestURLPath
		info.IsStream = savedIsStream
	}()

	info.RelayMode = relayconstant.RelayModeChatCompletions
	info.RequestURLPath = "/v1/chat/completions"
	if protocol == responsesBridgeClaudeMessages {
		info.RequestURLPath = "/v1/messages"
	}
	info.IsStream = chatReq.IsStream(c)

	verifiedClaude := protocol == responsesBridgeClaudeChat || protocol == responsesBridgeClaudeMessages
	routeKey := claudeRouteKey{channelID: info.ChannelId, model: info.OriginModelName}
	if verifiedClaude && routeKey.cooling(time.Now()) {
		return nil, claudeRouteCoolingError(c, info.IsStream)
	}

	resp, err := adaptor.DoRequest(c, info, body)
	if err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeDoRequestFailed, http.StatusInternalServerError)
	}
	if resp == nil {
		return nil, types.NewOpenAIError(fmt.Errorf("empty upstream response"), types.ErrorCodeBadResponse, http.StatusInternalServerError)
	}

	httpResp := resp.(*http.Response)
	statusCodeMappingStr := c.GetString("status_code_mapping")
	if httpResp.StatusCode != http.StatusOK {
		if verifiedClaude {
			routeKey.recordFailure(httpResp.StatusCode, time.Now())
		}
		if protocol == responsesBridgeClaudeMessages {
			return nil, codexClaudeHTTPError(httpResp)
		}
		newAPIError := service.RelayErrorHandler(c.Request.Context(), httpResp, false)
		service.ResetStatusCode(newAPIError, statusCodeMappingStr)
		return nil, newAPIError
	}

	if info.IsStream {
		return responsesChatStreamHandler(c, info, httpResp, request, protocol)
	}
	return responsesChatHandler(c, info, httpResp, request, protocol)
}

// The shared converter retains JSON function definitions. Normalize their
// selection to Chat format and reject requests that require an omitted tool.
func prepareFunctionOnlyChatRequest(req *dto.GeneralOpenAIRequest) error {
	req.Tools = slices.DeleteFunc(req.Tools, func(tool dto.ToolCallRequest) bool { return tool.Type != "function" })
	switch choice := req.ToolChoice.(type) {
	case string:
		if choice == "required" && len(req.Tools) == 0 {
			return fmt.Errorf("this model requires a JSON function tool for required tool choice")
		}
	case map[string]any:
		if choice["type"] != "function" {
			return fmt.Errorf("this model supports selection of JSON function tools only")
		}
		name, _ := choice["name"].(string)
		if nested, ok := choice["function"].(map[string]any); ok {
			name, _ = nested["name"].(string)
		}
		if !slices.ContainsFunc(req.Tools, func(tool dto.ToolCallRequest) bool { return tool.Function.Name == name }) {
			return fmt.Errorf("selected function tool is missing")
		}
		req.ToolChoice = map[string]any{"type": "function", "function": map[string]any{"name": name}}
	}
	for i := range req.Messages {
		if req.Messages[i].Role == "developer" {
			req.Messages[i].Role = "system"
		}
	}
	return nil
}

func responsesChatHandler(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response, request *dto.OpenAIResponsesRequest, protocol responsesBridgeProtocol) (*dto.Usage, *types.NewAPIError) {
	defer service.CloseResponseBodyGracefully(resp)

	responseBody, err := common.ReadAllCapped(resp.Body)
	if err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeReadResponseBodyFailed, http.StatusInternalServerError)
	}
	var chatResp dto.OpenAITextResponse
	var nativeUsage *dto.Usage
	var thinking claudeThinkingCapture
	if protocol == responsesBridgeClaudeMessages {
		var message dto.ClaudeResponse
		if err := common.Unmarshal(responseBody, &message); err != nil {
			return nil, codexClaudeBadResponse("invalid Claude response")
		}
		if message.Type != "message" || message.Error != nil {
			return nil, codexClaudeBadResponse("upstream Claude response failed")
		}
		chatResp = *claude.ResponseClaude2OpenAI(&message)
		for index := range message.Content {
			thinking.capture(&dto.ClaudeResponse{Type: "content_block_start", Index: &index, ContentBlock: &message.Content[index]})
			thinking.capture(&dto.ClaudeResponse{Type: "content_block_stop", Index: &index})
		}
		chatResp.Model = info.OriginModelName
		nativeUsage = usageFromClaudeMessage(message.Usage)
		if nativeUsage != nil {
			chatResp.Usage = *publicResponsesBridgeUsage(nativeUsage)
		}
		info.FinalRequestRelayFormat = types.RelayFormatClaude
	} else if err := common.Unmarshal(responseBody, &chatResp); err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
	}
	if oaiError := chatResp.GetOpenAIError(); oaiError != nil && oaiError.Type != "" {
		return nil, types.WithOpenAIError(*oaiError, resp.StatusCode)
	}

	responseID := helper.GetResponseID(c)
	responsesResp, usage, err := service.ChatCompletionsResponseToResponsesResponse(&chatResp, request, responseID)
	if err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
	}
	opaque, err := thinking.seal(info)
	if err != nil {
		return nil, codexClaudeBadResponse("could not preserve Claude tool continuation")
	}
	if opaque != "" {
		responsesResp.Output = append([]dto.ResponsesOutput{{Type: "reasoning", ID: "rs_" + responseID, Status: "completed", EncryptedContent: opaque}}, responsesResp.Output...)
	}
	service.CopyResponseHeaderCostFields(usage, resp.Header)
	if !service.ValidUsage(usage) {
		text := service.ExtractOutputTextFromResponses(responsesResp)
		usage = service.ResponseText2Usage(c, text, info.UpstreamModelName, info.GetEstimatePromptTokens())
		service.CopyResponseHeaderCostFields(usage, resp.Header)
		if protocol == responsesBridgeClaudeMessages {
			usage.UsageSemantic = dto.BillingUsageSemanticAnthropic
		}
		responsesResp.Usage = publicResponsesBridgeUsage(usage)
	}

	if dto.HasOpenAIUsageTokens(nativeUsage) {
		service.CopyResponseHeaderCostFields(nativeUsage, resp.Header)
		usage = nativeUsage
	}
	out, err := common.Marshal(responsesResp)
	if err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeJsonMarshalFailed, http.StatusInternalServerError)
	}
	service.IOCopyBytesGracefully(c, nil, out)
	return usage, nil
}

func responsesChatStreamHandler(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response, request *dto.OpenAIResponsesRequest, protocol responsesBridgeProtocol) (*dto.Usage, *types.NewAPIError) {
	if resp == nil || resp.Body == nil {
		return nil, types.NewOpenAIError(fmt.Errorf("invalid response"), types.ErrorCodeBadResponse, http.StatusInternalServerError)
	}

	responseID := helper.GetResponseID(c)
	messageID := "msg_" + responseID
	reasoningID := "rs_" + responseID
	createdAt := int(time.Now().Unix())
	responseModel := info.OriginModelName
	if responseModel == "" {
		responseModel = info.UpstreamModelName
	}
	var responseText strings.Builder
	var reasoningText strings.Builder
	usage := &dto.Usage{}

	// 推理与可见正文是两个独立的 output item，按出现顺序动态分配 output_index：
	// reasoning(type=reasoning) 走 summary_index 维度，message(type=message) 走 content_index 维度。
	// 不能把推理混入可见输出，否则会污染最终回答与计费文本。
	reasoningStarted := false
	messageStarted := false
	reasoningOutputIndex := -1
	messageOutputIndex := -1
	nextOutputIndex := 0
	type compatToolCall struct {
		itemID      string
		callID      string
		name        string
		arguments   strings.Builder
		outputIndex int
	}
	toolCalls := make(map[string]*compatToolCall)
	toolCallOrder := make([]*compatToolCall, 0)

	startReasoningItem := func() {
		reasoningStarted = true
		reasoningOutputIndex = nextOutputIndex
		nextOutputIndex++
		_ = writeResponsesCompatEvent(c, "response.output_item.added", map[string]any{
			"output_index": reasoningOutputIndex,
			"item": map[string]any{
				"id":      reasoningID,
				"type":    "reasoning",
				"status":  "in_progress",
				"summary": []any{},
			},
		})
		_ = writeResponsesCompatEvent(c, "response.reasoning_summary_part.added", map[string]any{
			"item_id":       reasoningID,
			"output_index":  reasoningOutputIndex,
			"summary_index": 0,
			"part": map[string]any{
				"type": "summary_text",
				"text": "",
			},
		})
	}

	startMessageItem := func() {
		messageStarted = true
		messageOutputIndex = nextOutputIndex
		nextOutputIndex++
		_ = writeResponsesCompatEvent(c, "response.output_item.added", map[string]any{
			"output_index": messageOutputIndex,
			"item": map[string]any{
				"id":      messageID,
				"type":    "message",
				"status":  "in_progress",
				"role":    "assistant",
				"content": []any{},
			},
		})
		_ = writeResponsesCompatEvent(c, "response.content_part.added", map[string]any{
			"item_id":       messageID,
			"output_index":  messageOutputIndex,
			"content_index": 0,
			"part": map[string]any{
				"type":        "output_text",
				"text":        "",
				"annotations": []any{},
			},
		})
	}

	c.Set("responses_stream_output_tracking", true)
	helper.SetEventStreamHeaders(c)
	if err := writeResponsesCompatEvent(c, "response.created", map[string]any{
		"response": responseEnvelope(responseID, createdAt, responseModel, "in_progress", nil, nil),
	}); err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponse, http.StatusInternalServerError)
	}

	finished := false
	var finishReason string
	var chunkErr error
	var claudeStream *claudeMessagesStream
	if protocol == responsesBridgeClaudeMessages {
		claudeStream = &claudeMessagesStream{}
		info.FinalRequestRelayFormat = types.RelayFormatClaude
	}
	helper.StreamScannerHandler(c, resp, info, func(data string, sr *helper.StreamResult) {
		var chunk *dto.ChatCompletionsStreamResponse
		if claudeStream != nil {
			chunk, chunkErr = claudeStream.decode(data)
			if chunkErr != nil {
				sr.Stop(chunkErr)
				return
			}
			if !reasoningStarted && (claudeStream.thinking.active || len(claudeStream.thinking.state.Blocks) > 0) {
				startReasoningItem()
			}
			if claudeStream.Stopped {
				sr.Done()
				return
			}
			if chunk == nil {
				return
			}
		} else {
			var chatChunk dto.ChatCompletionsStreamResponse
			if err := common.UnmarshalJsonStr(data, &chatChunk); err != nil {
				chunkErr = fmt.Errorf("invalid chat stream event")
				logger.LogError(c, "failed to unmarshal chat stream response")
				sr.Stop(chunkErr)
				return
			}
			if len(chatChunk.Choices) == 0 && chatChunk.Usage == nil {
				var event struct {
					Error json.RawMessage `json:"error"`
				}
				if json.Unmarshal([]byte(data), &event) == nil && len(event.Error) > 0 && string(event.Error) != "null" {
					chunkErr = fmt.Errorf("upstream chat stream error")
					sr.Stop(chunkErr)
					return
				}
			}
			chunk = &chatChunk
		}
		if chunk.IsFinished() {
			finished = true
			finishReason = *chunk.Choices[0].FinishReason
		}
		if chunk.Created != 0 {
			createdAt = int(chunk.Created)
		}
		if chunk.Usage != nil && service.ValidUsage(chunk.Usage) {
			usage = chunk.Usage
		}
		for _, choice := range chunk.Choices {
			if content := choice.Delta.GetContentString(); content != "" {
				c.Set("response_stream_output_sent", true)
				if !messageStarted {
					startMessageItem()
				}
				responseText.WriteString(content)
				if err := writeResponsesCompatEvent(c, "response.output_text.delta", map[string]any{
					"item_id":       messageID,
					"output_index":  messageOutputIndex,
					"content_index": 0,
					"delta":         content,
				}); err != nil {
					sr.Error(err)
					return
				}
			}
			if reasoningDelta := choice.Delta.GetReasoningContent(); reasoningDelta != "" {
				c.Set("response_stream_output_sent", true)
				if !reasoningStarted {
					startReasoningItem()
				}
				reasoningText.WriteString(reasoningDelta)
				if err := writeResponsesCompatEvent(c, "response.reasoning_summary_text.delta", map[string]any{
					"item_id":       reasoningID,
					"output_index":  reasoningOutputIndex,
					"summary_index": 0,
					"delta":         reasoningDelta,
				}); err != nil {
					sr.Error(err)
					return
				}
			}
			for position, delta := range choice.Delta.ToolCalls {
				c.Set("response_stream_output_sent", true)
				toolIndex := position
				if delta.Index != nil {
					toolIndex = *delta.Index
				}
				key := fmt.Sprintf("%d:%d", choice.Index, toolIndex)
				toolCall := toolCalls[key]
				if toolCall == nil {
					toolCall = &compatToolCall{
						itemID:      fmt.Sprintf("fc_%s_%d", responseID, len(toolCallOrder)),
						callID:      strings.TrimSpace(delta.ID),
						name:        strings.TrimSpace(delta.Function.Name),
						outputIndex: nextOutputIndex,
					}
					if toolCall.callID == "" {
						toolCall.callID = fmt.Sprintf("call_%s_%d", responseID, len(toolCallOrder))
					}
					nextOutputIndex++
					toolCalls[key] = toolCall
					toolCallOrder = append(toolCallOrder, toolCall)
					if err := writeResponsesCompatEvent(c, "response.output_item.added", map[string]any{
						"output_index": toolCall.outputIndex,
						"item": map[string]any{
							"id":        toolCall.itemID,
							"type":      "function_call",
							"status":    "in_progress",
							"arguments": "",
							"call_id":   toolCall.callID,
							"name":      toolCall.name,
						},
					}); err != nil {
						sr.Error(err)
						return
					}
				}
				if id := strings.TrimSpace(delta.ID); id != "" {
					toolCall.callID = id
				}
				if name := strings.TrimSpace(delta.Function.Name); name != "" {
					toolCall.name = name
				}
				if argumentsDelta := delta.Function.Arguments; argumentsDelta != "" {
					toolCall.arguments.WriteString(argumentsDelta)
					if err := writeResponsesCompatEvent(c, "response.function_call_arguments.delta", map[string]any{
						"item_id":      toolCall.itemID,
						"output_index": toolCall.outputIndex,
						"delta":        argumentsDelta,
					}); err != nil {
						sr.Error(err)
						return
					}
				}
			}
		}
	})

	// A disconnected or errored chat stream must never become a successful tool execution.
	hydrogenIncomplete := protocol == responsesBridgeZwacaHydrogen &&
		(info.StreamStatus.EndReason != relaycommon.StreamEndReasonDone ||
			(finishReason != "stop" && finishReason != "tool_calls"))
	if hydrogenIncomplete || chunkErr != nil || !info.StreamStatus.IsNormalEnd() ||
		(claudeStream != nil && (!claudeStream.Stopped || !claudeStream.Done)) ||
		(!finished && info.StreamStatus.EndReason != relaycommon.StreamEndReasonDone) ||
		(!messageStarted && len(toolCallOrder) == 0) {
		return nil, types.NewOpenAIError(fmt.Errorf("incomplete upstream chat response"), types.ErrorCodeBadResponse, http.StatusBadGateway)
	}
	for _, call := range toolCallOrder {
		if protocol != responsesBridgeChat && (call.name == "" || !json.Valid([]byte(call.arguments.String()))) {
			return nil, types.NewOpenAIError(fmt.Errorf("invalid upstream tool call"), types.ErrorCodeBadResponse, http.StatusBadGateway)
		}
	}
	text := responseText.String()
	reasoning := reasoningText.String()
	if claudeStream != nil {
		usage = claudeStream.Usage
	}
	if !service.ValidUsage(usage) && (claudeStream == nil || !dto.HasOpenAIUsageTokens(usage)) {
		// 计费回退需把推理内容计入补全 token：推理流即使无可见正文也消耗了输出，
		// 仅按可见 text 估算会漏计 reasoning，造成欠计费。
		var toolText strings.Builder
		for _, call := range toolCallOrder {
			toolText.WriteString(call.name)
			toolText.WriteString(call.arguments.String())
		}
		usage = service.ResponseText2Usage(c, text+reasoning+toolText.String(), info.UpstreamModelName, info.GetEstimatePromptTokens())
		if claudeStream != nil {
			usage.UsageSemantic = dto.BillingUsageSemanticAnthropic
		}
	}
	service.CopyResponseHeaderCostFields(usage, resp.Header)

	// 最终 output 数组必须按 output_index 顺序排列，槽位与事件中的 index 一致。
	ordered := make([]any, nextOutputIndex)

	if reasoningStarted {
		_ = writeResponsesCompatEvent(c, "response.reasoning_summary_text.done", map[string]any{
			"item_id":       reasoningID,
			"output_index":  reasoningOutputIndex,
			"summary_index": 0,
			"text":          reasoning,
		})
		summaryPart := map[string]any{
			"type": "summary_text",
			"text": reasoning,
		}
		_ = writeResponsesCompatEvent(c, "response.reasoning_summary_part.done", map[string]any{
			"item_id":       reasoningID,
			"output_index":  reasoningOutputIndex,
			"summary_index": 0,
			"part":          summaryPart,
		})
		reasoningItem := map[string]any{
			"id":      reasoningID,
			"type":    "reasoning",
			"status":  "completed",
			"summary": []any{summaryPart},
		}
		if claudeStream != nil {
			opaque, err := claudeStream.thinking.seal(info)
			if err != nil {
				return nil, codexClaudeBadResponse("could not preserve Claude tool continuation")
			}
			if opaque != "" {
				reasoningItem["encrypted_content"] = opaque
			}
		}
		ordered[reasoningOutputIndex] = reasoningItem
	}

	for _, toolCall := range toolCallOrder {
		arguments := toolCall.arguments.String()
		_ = writeResponsesCompatEvent(c, "response.function_call_arguments.done", map[string]any{
			"item_id":      toolCall.itemID,
			"output_index": toolCall.outputIndex,
			"arguments":    arguments,
		})
		item := map[string]any{
			"id":        toolCall.itemID,
			"type":      "function_call",
			"status":    "completed",
			"arguments": arguments,
			"call_id":   toolCall.callID,
			"name":      toolCall.name,
		}
		ordered[toolCall.outputIndex] = item
	}

	if messageStarted {
		content := map[string]any{
			"type":        "output_text",
			"text":        text,
			"annotations": []any{},
		}
		messageItem := map[string]any{
			"id":      messageID,
			"type":    "message",
			"status":  "completed",
			"role":    "assistant",
			"content": []any{content},
		}
		_ = writeResponsesCompatEvent(c, "response.output_text.done", map[string]any{
			"item_id":       messageID,
			"output_index":  messageOutputIndex,
			"content_index": 0,
			"text":          text,
		})
		_ = writeResponsesCompatEvent(c, "response.content_part.done", map[string]any{
			"item_id":       messageID,
			"output_index":  messageOutputIndex,
			"content_index": 0,
			"part":          content,
		})
		ordered[messageOutputIndex] = messageItem
	}

	// Codex records output_item.done in arrival order for the next tool turn.
	for index, item := range ordered {
		if err := writeResponsesCompatEvent(c, "response.output_item.done", map[string]any{
			"output_index": index,
			"item":         item,
		}); err != nil {
			return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponse, http.StatusBadGateway)
		}
	}
	if err := writeResponsesCompatEvent(c, "response.completed", map[string]any{
		"response": responseEnvelope(responseID, createdAt, responseModel, "completed", ordered, publicResponsesBridgeUsage(usage)),
	}); err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponse, http.StatusBadGateway)
	}
	c.Set("response_completed_seen", true)

	return usage, nil
}

func responseEnvelope(id string, createdAt int, model string, status string, output []any, usage *dto.Usage) map[string]any {
	if output == nil {
		output = []any{}
	}
	var publicUsage map[string]any
	if usage != nil {
		publicUsage = map[string]any{
			"input_tokens": usage.PromptTokens, "output_tokens": usage.CompletionTokens, "total_tokens": usage.TotalTokens,
			"input_tokens_details":  map[string]int{"cached_tokens": usage.PromptTokensDetails.CachedTokens},
			"output_tokens_details": map[string]int{"reasoning_tokens": usage.CompletionTokenDetails.ReasoningTokens},
		}
	}

	return map[string]any{
		"id":                   id,
		"object":               "response",
		"created_at":           createdAt,
		"status":               status,
		"error":                nil,
		"incomplete_details":   nil,
		"instructions":         nil,
		"max_output_tokens":    nil,
		"model":                model,
		"output":               output,
		"parallel_tool_calls":  true,
		"previous_response_id": nil,
		"reasoning":            nil,
		"store":                false,
		"temperature":          nil,
		"text":                 nil,
		"tool_choice":          "auto",
		"tools":                []any{},
		"top_p":                nil,
		"truncation":           "disabled",
		"usage":                publicUsage,
		"user":                 nil,
		"metadata":             nil,
	}
}

func writeResponsesCompatEvent(c *gin.Context, eventType string, payload map[string]any) error {
	if payload == nil {
		payload = map[string]any{}
	}
	payload["type"] = eventType
	jsonData, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	return helper.ResponseChunkData(c, dto.ResponsesStreamResponse{Type: eventType}, string(jsonData))
}
