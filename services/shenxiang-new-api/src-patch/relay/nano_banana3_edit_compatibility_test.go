package relay

import (
	"encoding/json"
	"errors"
	"net/http"
	"testing"

	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/types"
	"github.com/stretchr/testify/require"
)

func TestNanoBanana3EditCompatibilityOnlyDropsRejectedOutputOptions(t *testing.T) {
	request := &dto.GeminiChatRequest{
		Contents: []dto.GeminiChatContent{{Role: "user", Parts: []dto.GeminiPart{{Text: "blue circle"}}}},
		GenerationConfig: dto.GeminiChatGenerationConfig{
			ImageConfig: json.RawMessage(`{"imageSize":"4K","aspectRatio":"16:9","background":"TRANSPARENT","imageOutputOptions":{"mimeType":"image/png"}}`),
		},
	}
	rejection := "unsupported imageConfig field: imageOutputOptions"
	for _, test := range []struct {
		status  int
		message string
		retry   bool
	}{
		{http.StatusBadRequest, rejection, true},
		{http.StatusBadRequest, "unsupported imageConfig field: imageSize", false},
		{http.StatusBadGateway, rejection, false},
		{http.StatusGatewayTimeout, "timeout", false},
	} {
		err := types.NewOpenAIError(errors.New(test.message), types.ErrorCodeBadResponseStatusCode, test.status)
		body := nanoBanana3EditCompatibilityBody(request, err)
		if !test.retry {
			require.Nil(t, body)
			continue
		}
		var retry dto.GeminiChatRequest
		require.NoError(t, json.Unmarshal(body, &retry))
		require.Equal(t, request.Contents, retry.Contents)
		require.JSONEq(t, `{"imageSize":"4K","aspectRatio":"16:9","background":"TRANSPARENT"}`, string(retry.GenerationConfig.ImageConfig))
		require.Contains(t, string(request.GenerationConfig.ImageConfig), "imageOutputOptions")
		require.Nil(t, nanoBanana3EditCompatibilityBody(&retry, err))
	}
}
