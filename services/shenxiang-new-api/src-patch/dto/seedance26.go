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

// Seedance26EstimateTokens reserves at most 30 seconds for adaptive output
// and 30 seconds for video references whose total duration is not known here.
func Seedance26EstimateTokens(resolution, ratio string, seconds int, hasVideo bool) int {
	var dimensions map[string][2]int
	switch resolution {
	case "480p":
		dimensions = map[string][2]int{"16:9": {854, 480}, "1:1": {640, 640}, "21:9": {992, 432}, "4:3": {752, 560}, "9:16": {480, 854}, "3:4": {560, 752}}
	case "720p":
		dimensions = map[string][2]int{"16:9": {1280, 720}, "1:1": {960, 960}, "21:9": {1470, 630}, "4:3": {1112, 834}, "9:16": {720, 1280}, "3:4": {834, 1112}}
	case "1080p":
		dimensions = map[string][2]int{"16:9": {1920, 1080}, "1:1": {1440, 1440}, "21:9": {2206, 946}, "4:3": {1664, 1248}, "9:16": {1080, 1920}, "3:4": {1248, 1664}}
	case "4k":
		dimensions = map[string][2]int{"16:9": {3840, 2160}, "1:1": {2880, 2880}, "21:9": {4398, 1886}, "4:3": {3326, 2494}, "9:16": {2160, 3840}, "3:4": {2494, 3326}}
	}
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
