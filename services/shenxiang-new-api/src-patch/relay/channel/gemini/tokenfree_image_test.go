package gemini

import (
	"context"
	"testing"

	"github.com/QuantumNous/new-api/dto"
	"github.com/stretchr/testify/require"
)

func TestNanoBanana3SpecialSignedDownloadBoundaries(t *testing.T) {
	const good = "https://d.tokenfree.dev/downloads/task/image.jpg?token=fixture"
	_, err := tokenfreeDownloadURL(good)
	require.NoError(t, err)
	for _, bad := range []string{
		"http://d.tokenfree.dev/downloads/test?token=x",
		"https://d.tokenfree.dev.example.com/downloads/test?token=x",
		"https://d.tokenfree.dev:443/downloads/test?token=x",
		"https://d.tokenfree.dev/api/status?token=x",
		"https://d.tokenfree.dev/downloads/test",
	} {
		_, err := tokenfreeDownloadURL(bad)
		require.Error(t, err)
	}

	var result dto.GeminiChatResponse
	result.Candidates = append(result.Candidates, dto.GeminiChatCandidate{
		Content: dto.GeminiChatContent{Parts: []dto.GeminiPart{{
			FileData: &dto.GeminiFileData{FileUri: good, MimeType: "image/jpeg"},
		}}},
	})
	err = hydrateTokenfreeImage(context.Background(), &result, func(_ context.Context, u string) ([]byte, error) {
		require.Equal(t, good, u)
		return []byte("image fixture"), nil
	})
	require.NoError(t, err)
	part := result.Candidates[0].Content.Parts[0]
	require.Nil(t, part.FileData)
	require.Equal(t, "image/jpeg", part.InlineData.MimeType)
	require.NotEmpty(t, part.InlineData.Data)
}
