package dto

import (
	"errors"
	"image"
	"strings"
)

const (
	Flux31Model        = "flux-3.1-image"
	Flux31ChannelTag   = "xingren-flux31-image"
	Flux31BaseURL      = "https://api.tu-zi.com"
	Flux31PriceCNY     = 0.165
	Flux31PriceVersion = "flux31-cny-20261210"
)

func Flux31Size(size string) image.Point {
	switch size {
	case "", "1024x1024":
		return image.Pt(1024, 1024)
	case "1536x1024":
		return image.Pt(1536, 1024)
	case "1024x1536":
		return image.Pt(1024, 1536)
	default:
		return image.Point{}
	}
}

func ValidateFlux31ImageRequest(request *ImageRequest) error {
	if request == nil || strings.TrimSpace(request.Prompt) == "" {
		return errors.New("FLUX 3.1 需要图片提示词")
	}
	if request.N != nil && *request.N != 1 || request.Stream != nil && *request.Stream {
		return errors.New("FLUX 3.1 每次只支持生成一张图片，暂不支持流式输出")
	}
	if request.AspectRatio != "" {
		sizes := map[string]string{"1:1": "1024x1024", "3:2": "1536x1024", "2:3": "1024x1536"}
		size, ok := sizes[request.AspectRatio]
		if !ok || request.Size != "" && request.Size != size {
			return errors.New("FLUX 3.1 画幅与输出尺寸不匹配")
		}
		request.Size = size
	}
	if Flux31Size(request.Size).X == 0 {
		return errors.New("FLUX 3.1 支持 1024×1024、1536×1024 和 1024×1536")
	}
	if request.Size == "" {
		request.Size = "1024x1024"
	}
	if request.ResponseFormat != "" && request.ResponseFormat != "b64_json" {
		return errors.New("FLUX 3.1 当前支持 b64_json 输出")
	}
	if len(request.Image) != 0 || len(request.Images) != 0 || len(request.Mask) != 0 || len(request.Extra["image_url"]) != 0 ||
		len(request.Extra["image_urls"]) != 0 || request.LayerDecomposition {
		return errors.New("FLUX 3.1 编辑请上传一张参考图")
	}
	return nil
}
