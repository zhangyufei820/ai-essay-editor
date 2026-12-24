package claude

import (
	"encoding/json"

	"github.com/QuantumNous/new-api/dto"
)

// ApplyCodexReasoningEffort applies each registered model's thinking mode
// after the shared Chat-to-Messages conversion.
func ApplyCodexReasoningEffort(request *dto.ClaudeRequest, effort string) {
	manualThinking := false
	switch request.Model {
	case "claude-opus-4-6", "claude-opus-4-7", "claude-opus-4-8",
		"claude-opus-5", "claude-opus-5-5", "claude-opus-5-6", "claude-sonnet-4-6", "claude-sonnet-5":
	case "claude-haiku-4-5-20251001":
		manualThinking = true
	default:
		return
	}

	switch effort {
	case "minimal":
		effort = "low"
	case "ultra":
		effort = "max"
	case "low", "medium", "high", "xhigh", "max", "none":
	default:
		return
	}

	choice, _ := request.ToolChoice.(*dto.ClaudeToolChoice)
	// Anthropic only allows auto or none tool selection with thinking.
	if effort == "none" || (choice != nil && (choice.Type == "any" || choice.Type == "tool")) {
		request.Thinking = nil
		request.OutputConfig = nil
		return
	}

	request.Temperature = nil
	request.TopP = nil
	request.TopK = nil

	if manualThinking {
		request.OutputConfig = nil
		// Anthropic requires a budget of at least 1024 and below max_tokens.
		if request.MaxTokens == nil || *request.MaxTokens <= 1024 {
			request.Thinking = nil
			return
		}
		budget := uint(4096)
		switch effort {
		case "low":
			budget = 1280
		case "medium":
			budget = 2048
		}
		budgetTokens := int(min(budget, *request.MaxTokens-1))
		request.Thinking = &dto.Thinking{Type: "enabled", BudgetTokens: &budgetTokens}
		return
	}

	request.Thinking = &dto.Thinking{Type: "adaptive", Display: "summarized"}
	request.OutputConfig = json.RawMessage(`{"effort":"` + effort + `"}`)
}
