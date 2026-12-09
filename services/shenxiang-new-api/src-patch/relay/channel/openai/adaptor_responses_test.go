package openai

import (
	"testing"

	"github.com/QuantumNous/new-api/dto"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/stretchr/testify/require"
)

func TestConvertOpenAIResponsesRequestPreservesGeminiReasoningEffort(t *testing.T) {
	models := []string{"gemini-4-neon", "gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.6-flash"}
	for _, model := range models {
		for _, effort := range []string{"low", "medium", "high"} {
			t.Run(model+"/"+effort, func(t *testing.T) {
				adaptor := &Adaptor{}
				info := &relaycommon.RelayInfo{}
				request := dto.OpenAIResponsesRequest{
					Model:     model,
					Reasoning: &dto.Reasoning{Effort: effort},
				}

				result, err := adaptor.ConvertOpenAIResponsesRequest(nil, info, request)

				require.NoError(t, err)
				converted, ok := result.(dto.OpenAIResponsesRequest)
				require.True(t, ok)
				require.Equal(t, model, converted.Model)
				require.NotNil(t, converted.Reasoning)
				require.Equal(t, effort, converted.Reasoning.Effort)
				require.Equal(t, effort, info.ReasoningEffort)
			})
		}
	}
}
