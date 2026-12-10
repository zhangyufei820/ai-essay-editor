package dto

import (
	"errors"
	"strings"
)

const (
	Flux31Model        = "flux-3.1-image"
	Flux31ChannelTag   = "xingren-flux31-image"
	Flux31BaseURL      = "https://api.tu-zi.com"
	Flux31PriceCNY     = 0.165
	Flux31PriceVersion = "flux31-cny-20261210"
)

func ValidateFlux31ImageRequest(request *ImageRequest) error {
	if request == nil || strings.TrimSpace(request.Prompt) == "" {
		return errors.New("FLUX 3.1 需要图片提示词")
	}
	if request.N != nil && *request.N != 1 || request.Stream != nil && *request.Stream {
		return errors.New("FLUX 3.1 每次只支持生成一张图片，暂不支持流式输出")
	}
	if request.Size != "" && request.Size != "1024x1024" || request.AspectRatio != "" && request.AspectRatio != "1:1" {
		return errors.New("FLUX 3.1 当前仅支持 1024×1024 方图")
	}
	if request.ResponseFormat != "" && request.ResponseFormat != "b64_json" {
		return errors.New("FLUX 3.1 当前支持 b64_json 输出")
	}
	if len(request.Image) != 0 || len(request.Images) != 0 || len(request.Mask) != 0 || len(request.Extra["image_url"]) != 0 ||
		len(request.Extra["image_urls"]) != 0 || request.LayerDecomposition {
		return errors.New("FLUX 3.1 当前仅支持文生图")
	}
	return nil
}
