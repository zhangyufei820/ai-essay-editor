package claude

import (
	"encoding/json"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/dto"
	"github.com/stretchr/testify/require"
)

func TestCodexClaudeAdaptiveReasoningEffort(t *testing.T) {
	for input, effort := range map[string]string{
		"minimal": "low", "low": "low", "medium": "medium", "high": "high",
		"xhigh": "xhigh", "max": "max", "ultra": "max",
	} {
		t.Run(input, func(t *testing.T) {
			req := &dto.ClaudeRequest{
				Model:       "claude-opus-4-7",
				Thinking:    &dto.Thinking{Type: "enabled", BudgetTokens: common.GetPointer(2048)},
				Temperature: common.GetPointer(0.5),
				TopP:        common.GetPointer(0.5),
				TopK:        common.GetPointer(10),
				ToolChoice:  &dto.ClaudeToolChoice{Type: "auto"},
			}

			ApplyCodexReasoningEffort(req, input)

			require.Equal(t, &dto.Thinking{Type: "adaptive", Display: "summarized"}, req.Thinking)
			var output dto.OutputConfigForEffort
			require.NoError(t, json.Unmarshal(req.OutputConfig, &output))
			require.Equal(t, effort, output.Effort)
			require.Nil(t, req.Temperature)
			require.Nil(t, req.TopP)
			require.Nil(t, req.TopK)
		})
	}
}

func TestCodexClaudeForcedToolChoicePreservesChoice(t *testing.T) {
	for _, choice := range []*dto.ClaudeToolChoice{{Type: "any"}, {Type: "tool", Name: "lookup"}} {
		req := &dto.ClaudeRequest{
			Model:        "claude-opus-5",
			ToolChoice:   choice,
			Thinking:     &dto.Thinking{Type: "enabled"},
			OutputConfig: json.RawMessage(`{"effort":"high"}`),
		}
		ApplyCodexReasoningEffort(req, "high")
		require.Same(t, choice, req.ToolChoice)
		require.Nil(t, req.Thinking)
		require.Empty(t, req.OutputConfig)
	}
}

func TestCodexClaudeReasoningOff(t *testing.T) {
	req := &dto.ClaudeRequest{
		Model:        "claude-opus-5-5",
		Thinking:     &dto.Thinking{Type: "enabled"},
		OutputConfig: json.RawMessage(`{"effort":"high"}`),
	}
	ApplyCodexReasoningEffort(req, "none")
	require.Nil(t, req.Thinking)
	require.Empty(t, req.OutputConfig)
}

func TestCodexClaudeManualReasoningEffort(t *testing.T) {
	for _, test := range []struct {
		effort string
		limit  uint
		budget int
	}{
		{"low", 8192, 1280},
		{"medium", 8192, 2048},
		{"high", 8192, 4096},
		{"ultra", 8192, 4096},
		{"high", 2048, 2047},
		{"low", 1024, 0},
	} {
		req := &dto.ClaudeRequest{
			Model:       "claude-haiku-4-5-20251001",
			MaxTokens:   &test.limit,
			Temperature: common.GetPointer(0.5),
		}
		ApplyCodexReasoningEffort(req, test.effort)
		require.Equal(t, test.limit, *req.MaxTokens)
		require.Empty(t, req.OutputConfig)
		if test.budget == 0 {
			require.Nil(t, req.Thinking)
			continue
		}
		require.Equal(t, &dto.Thinking{Type: "enabled", BudgetTokens: &test.budget}, req.Thinking)
		require.Nil(t, req.Temperature)
	}
}
