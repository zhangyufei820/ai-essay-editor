package relay

import (
	"fmt"
	"net/http"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/relay/channel/claude"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/types"
)

type claudeMessagesStream struct {
	claude.ClaudeResponseInfo
	thinking claudeThinkingCapture
}

func (s *claudeMessagesStream) decode(data string) (*dto.ChatCompletionsStreamResponse, error) {
	var event dto.ClaudeResponse
	if err := common.UnmarshalJsonStr(data, &event); err != nil {
		return nil, fmt.Errorf("invalid Claude stream event")
	}
	if event.Type == "error" || event.Error != nil {
		return nil, fmt.Errorf("upstream Claude stream failed")
	}
	s.thinking.capture(&event)
	if event.Delta != nil && event.Delta.Type == "input_json_delta" && event.Delta.PartialJson == nil {
		return nil, fmt.Errorf("invalid Claude tool argument delta")
	}
	chunk := claude.StreamResponseClaude2OpenAI(&event)
	if !claude.FormatClaudeResponseInfo(&event, chunk, &s.ClaudeResponseInfo) {
		return nil, nil
	}
	return chunk, nil
}

func codexClaudeBadResponse(reason string) *types.NewAPIError {
	return types.NewOpenAIError(fmt.Errorf("%s", reason), types.ErrorCodeBadResponseBody, http.StatusBadGateway)
}

func codexClaudeHTTPError(resp *http.Response) *types.NewAPIError {
	service.CloseResponseBodyGracefully(resp)
	// Preserve the provider HTTP status in local diagnostics. Its body and
	// headers may contain credentials or private model and endpoint details.
	return types.NewOpenAIError(fmt.Errorf("upstream Claude returned HTTP %d", resp.StatusCode),
		types.ErrorCodeBadResponseStatusCode, http.StatusBadGateway)
}

func usageFromClaudeMessage(source *dto.ClaudeUsage) *dto.Usage {
	if source == nil {
		return nil
	}
	usage := &dto.Usage{
		PromptTokens: source.InputTokens, CompletionTokens: source.OutputTokens,
		TotalTokens:                 source.InputTokens + source.OutputTokens,
		UsageSemantic:               dto.BillingUsageSemanticAnthropic,
		ClaudeCacheCreation5mTokens: source.GetCacheCreation5mTokens(),
		ClaudeCacheCreation1hTokens: source.GetCacheCreation1hTokens(),
	}
	usage.PromptTokensDetails.CachedTokens = source.CacheReadInputTokens
	usage.PromptTokensDetails.CachedCreationTokens = source.CacheCreationInputTokens
	service.CopyClaudeUsageCostFields(usage, source)
	return usage
}

// Anthropic reports uncached input separately. Responses exposes total input;
// settlement still needs the original Anthropic counts and cache-write split.
func publicResponsesBridgeUsage(usage *dto.Usage) *dto.Usage {
	if usage == nil || usage.UsageSemantic != dto.BillingUsageSemanticAnthropic {
		return usage
	}
	clone := *usage
	cacheWrite := max(usage.PromptTokensDetails.CachedCreationTokens, usage.ClaudeCacheCreation5mTokens+usage.ClaudeCacheCreation1hTokens)
	clone.PromptTokens += usage.PromptTokensDetails.CachedTokens + cacheWrite
	clone.InputTokens = clone.PromptTokens
	clone.OutputTokens = clone.CompletionTokens
	clone.TotalTokens = clone.InputTokens + clone.OutputTokens
	clone.UsageSemantic = dto.BillingUsageSemanticOpenAI
	return &clone
}
