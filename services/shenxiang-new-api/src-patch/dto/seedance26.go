package dto

import (
	_ "embed"
	"encoding/json"
	"strings"
)

const (
	Seedance26Model      = "doubao-seedance-2-6-261215"
	Seedance26FlashModel = "doubao-seedance-2-6-flash-261215"
	Seedance26BaseURL    = "https://api.tu-zi.com"
	Seedance26ChannelTag = "xingren-tuzi-seedance26-video"
	Seedance26Groups     = "default,standard,pro,code,internal"
)

func IsSeedance26Model(model string) bool {
	return model == Seedance26Model || model == Seedance26FlashModel
}

//go:embed seedance26_prices.json
var seedance26PriceData []byte

var seedance26Rates = func() map[string]map[string][2]float64 {
	var rates map[string]map[string][2]float64
	if err := json.Unmarshal(seedance26PriceData, &rates); err != nil {
		panic(err)
	}
	return rates
}()

// Rates are CNY per million video tokens: [without input video, with input video].
func Seedance26TokenRate(model, resolution string, hasVideo bool) float64 {
	rates := seedance26Rates[model][strings.ToLower(resolution)]
	if hasVideo {
		return rates[1]
	}
	return rates[0]
}

//go:embed seedance26_dimensions.json
var seedance26DimensionData []byte

var seedance26Dimensions = func() map[string]map[string][2]int {
	var sizes map[string]map[string][2]int
	if err := json.Unmarshal(seedance26DimensionData, &sizes); err != nil {
		panic(err)
	}
	return sizes
}()

func Seedance26ReferenceLimits(name string) (images, perAVType int) {
	if name == Seedance26FlashModel {
		return 10, 5
	}
	return 30, 10
}

// Seedance26EstimateTokens reserves at most 30 seconds for adaptive output
// and 30 seconds for video references whose total duration is not known here.
func Seedance26EstimateTokens(resolution, ratio string, seconds int, hasVideo bool) int {
	dimensions := seedance26Dimensions[strings.ToLower(resolution)]
	size := dimensions[ratio]
	pixels := size[0] * size[1]
	if ratio == "adaptive" {
		for _, size := range dimensions {
			pixels = max(pixels, size[0]*size[1])
		}
	}
	if seconds == -1 {
		seconds = 30
	}
	if hasVideo {
		seconds += 30
	}
	return (seconds*pixels*24 + 1023) / 1024
}
