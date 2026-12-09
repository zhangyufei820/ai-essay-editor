package dto

import (
	"encoding/json"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestNanoBanana3PriceAndImageOptions(t *testing.T) {
	for _, example := range []struct {
		size string
		bill string
		cny  float64
	}{
		{"", "1K", 0.132},
		{"1k", "1K", 0.132},
		{"2K", "2K", 0.176},
		{"4K", "4K", 0.231},
		{"768x512", "1K", 0.132},
	} {
		request := &ImageRequest{Model: NanoBanana3Model, ImageSize: example.size}
		size, err := NanoBanana3ImageSize(request)
		require.NoError(t, err)
		require.Equal(t, example.bill, size)
		require.Equal(t, example.cny, request.GetTokenCountMeta().ImagePriceCNY)
	}

	for _, request := range []ImageRequest{
		{ImageSize: "8K"},
		{ImageSize: "4K", Resolution: "1K"},
		{ImageSize: "1920x1080"},
		{ImageSize: "768x512", AspectRatio: "1:1"},
		{ImageSize: "1K", GenerationConfig: json.RawMessage(`{"imageConfig":{"imageSize":"4K"}}`)},
		{ImageSize: "1K", GenerationConfig: json.RawMessage(`{"imageConfig":{"task":"SVG_LAYERING"}}`)},
		{Mask: json.RawMessage(`"data:image/png;base64,AA=="`)},
		{GenerationConfig: json.RawMessage(`{"imageConfig":{"background":"TRANSPARENT","imageOutputOptions":{"mimeType":"image/jpeg"}}}`)},
	} {
		t.Run(request.ImageSize+string(request.GenerationConfig)+string(request.Mask), func(t *testing.T) {
			_, err := NanoBanana3ImageSize(&request)
			require.Error(t, err)
		})
	}
}
