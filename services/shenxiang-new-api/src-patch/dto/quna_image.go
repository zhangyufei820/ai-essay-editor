package dto

import (
	"image"
	"strings"
)

const (
	QunaImage25Model      = "gpt-image-2.5-special"
	QunaImage26Model      = "gpt-image-2.6-special"
	QunaImageBaseURL      = "https://qunaapi.com"
	QunaImagePriceCNY     = 0.12
	QunaImagePriceVersion = "special-image-cny-v1"
	QunaImageReferenceMax = 20 << 20
)

var qunaImageRoutes = map[string]struct{ model, upstream string }{
	"quna-image-v1-25":          {QunaImage25Model, "gpt-image-2.5-超分"},
	"quna-image-v1-25-flare":    {QunaImage25Model, "gpt-image-2.5-flare-超分"},
	"quna-image-v1-25-sunburst": {QunaImage25Model, "gpt-image-2.5-sunburst-超分"},
	"quna-image-v1-26":          {QunaImage26Model, "gpt-image-2.6-超分"},
	"quna-image-v1-26-flare":    {QunaImage26Model, "gpt-image-2.6-flare-超分"},
	"quna-image-v1-26-sunburst": {QunaImage26Model, "gpt-image-2.6-sunburst-超分"},
}

func IsQunaImageModel(name string) bool {
	return name == QunaImage25Model || name == QunaImage26Model
}

func QunaImageUpstreamForTag(model, tag string) string {
	if route, ok := qunaImageRoutes[tag]; ok && model == route.model {
		return route.upstream
	}
	return ""
}

func IsQunaImageUpstreamModel(name string) bool {
	name = strings.TrimSpace(name)
	for _, route := range qunaImageRoutes {
		if strings.EqualFold(name, route.upstream) {
			return true
		}
	}
	return false
}

func QunaImageMatchesSeries(model, upstream string) bool {
	for _, route := range qunaImageRoutes {
		if route.model == model && route.upstream == upstream {
			return true
		}
	}
	return false
}

func QunaImageSize(size string) image.Point {
	width, height, ok := parseDiscountImage2PixelSize(size)
	if !ok || width%16 != 0 || height%16 != 0 ||
		!QunaImageOutputSizeAllowed(image.Pt(width, height)) {
		return image.Point{}
	}
	return image.Pt(width, height)
}

// Auto output can use native pixels that are not aligned to the explicit size grid.
func QunaImageOutputSizeAllowed(size image.Point) bool {
	w, h := size.X, size.Y
	return w > 0 && h > 0 && w <= 3840 && h <= 3840 &&
		w <= 3*h && h <= 3*w && w*h >= 655360 && w*h <= 8294400
}
