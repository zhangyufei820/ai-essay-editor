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
		{"8K", "8K", 0.253},
		{"768x512", "1K", 0.132},
	} {
		request := &ImageRequest{Model: NanoBanana3Model, ImageSize: example.size}
		size, err := NanoBanana3ImageSize(request)
		require.NoError(t, err)
		require.Equal(t, example.bill, size)
		require.Equal(t, example.cny, request.GetTokenCountMeta().ImagePriceCNY)
	}

	for _, request := range []ImageRequest{
		{ImageSize: "8K", Background: json.RawMessage(`"transparent"`), OutputFormat: json.RawMessage(`"jpeg"`)},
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

func TestNanoBanana3EightKOptionsAndRetailQuota(t *testing.T) {
	request := ImageRequest{
		Model: NanoBanana3Model, ImageSize: "8K", AspectRatio: "1:1",
		OutputFormat: json.RawMessage(`"jpeg"`),
	}
	size, err := NanoBanana3ImageSize(&request)
	require.NoError(t, err)
	require.Equal(t, "8K", size)
	price, err := NanoBanana3PriceCNY(size)
	require.NoError(t, err)
	require.Equal(t, 0.253, price)
	require.Equal(t, 17329, NanoBanana3Quota(price, 7.3, 500000))
	require.Equal(t, price, request.GetTokenCountMeta().ImagePriceCNY)

	for label, update := range map[string]func(*ImageRequest){
		"aspect ratio": func(r *ImageRequest) { r.AspectRatio = "16:9" },
		"PNG":          func(r *ImageRequest) { r.OutputFormat = json.RawMessage(`"png"`) },
		"transparency": func(r *ImageRequest) {
			r.Background = json.RawMessage(`"transparent"`)
			r.OutputFormat = json.RawMessage(`"png"`)
		},
		"reference":     func(r *ImageRequest) { r.Images = json.RawMessage(`["reference"]`) },
		"single source": func(r *ImageRequest) { r.Image = json.RawMessage(`"reference"`) },
	} {
		t.Run(label, func(t *testing.T) {
			selected := request
			update(&selected)
			size, err := NanoBanana3ImageSize(&selected)
			require.NoError(t, err)
			require.Equal(t, "8K", size)
		})
	}
}

func TestNanoBanana3SpecialFixedPriceAndCapabilities(t *testing.T) {
	for _, size := range []string{"1K", "2K", "4K"} {
		r := &ImageRequest{Model: NanoBanana3SpecialModel, ImageSize: size}
		options, err := ParseNanoBanana3ImageOptions(r)
		require.NoError(t, err)
		require.Equal(t, "1:1", options.ImageConfig.AspectRatio)
		price, err := NanoBanana3PriceForModel(r.Model, options.BillingSize)
		require.NoError(t, err)
		require.Equal(t, 0.12, price)
	}
	for _, r := range []ImageRequest{
		{ImageSize: "8K"},
		{ImageSize: "768x768"},
		{ImageSize: "4K", AspectRatio: "16:9"},
	} {
		r.Model = NanoBanana3SpecialModel
		_, err := ParseNanoBanana3ImageOptions(&r)
		require.Error(t, err)
	}
}
