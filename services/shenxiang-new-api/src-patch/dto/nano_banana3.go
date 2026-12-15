package dto

import (
	"encoding/json"
	"fmt"
	"strconv"
	"strings"

	"github.com/shopspring/decimal"
)

const NanoBanana3Model = "gemini-nano-banana-3"
const NanoBanana3SpecialModel = "gemini-nano-banana-3-special"
const NanoBanana3SpecialTag = "xingren-banana3-special-image"
const NanoBanana3SpecialBaseURL = "https://api.tokenfree.dev"
const NanoBanana3SpecialPriceCNY = 0.12
const NanoBanana3SpecialPriceVersion = "banana3-special-cny-v1"
const NanoBanana3PriceVersion = "banana3-cny-20261209"
const NanoBanana3EightKPriceVersion = "banana3-8k-cny-20261210"
const NanoBanana3MaxImages = 14
const NanoBanana3ReferenceBytes = 14 * 1024 * 1024

type NanoBanana3OutputOptions struct {
	MimeType           string `json:"mimeType,omitempty"`
	CompressionQuality *int   `json:"compressionQuality,omitempty"`
}

type NanoBanana3ImageConfig struct {
	ImageSize          string                    `json:"imageSize,omitempty"`
	AspectRatio        string                    `json:"aspectRatio,omitempty"`
	Background         string                    `json:"background,omitempty"`
	ImageOutputOptions *NanoBanana3OutputOptions `json:"imageOutputOptions,omitempty"`
}

type NanoBanana3ImageOptions struct {
	ImageConfig    NanoBanana3ImageConfig
	ThinkingConfig *GeminiThinkingConfig
	BillingSize    string
}

func IsNanoBanana3Model(model string) bool {
	return strings.EqualFold(strings.TrimSpace(model), NanoBanana3Model) || IsNanoBanana3SpecialModel(model)
}

func IsNanoBanana3SpecialModel(model string) bool {
	return strings.EqualFold(strings.TrimSpace(model), NanoBanana3SpecialModel)
}

func NanoBanana3PriceForModel(model, resolution string) (float64, error) {
	if IsNanoBanana3SpecialModel(model) {
		if resolution == "1K" || resolution == "2K" || resolution == "4K" {
			return NanoBanana3SpecialPriceCNY, nil
		}
		return 0, fmt.Errorf("banana 3特价支持 1K、2K 和 4K")
	}
	return NanoBanana3PriceCNY(resolution)
}

func NanoBanana3PriceCNY(resolution string) (float64, error) {
	switch resolution {
	case "1K":
		return 0.132, nil
	case "2K":
		return 0.176, nil
	case "4K":
		return 0.231, nil
	case "8K":
		return 0.253, nil
	default:
		return 0, fmt.Errorf("Nano Banana 3 不支持该分辨率")
	}
}

func NanoBanana3Quota(priceCNY, exchange, quotaPerUnit float64) int {
	return int(decimal.NewFromFloat(priceCNY).Mul(decimal.NewFromFloat(quotaPerUnit)).
		Div(decimal.NewFromFloat(exchange)).Round(0).IntPart())
}

func NanoBanana3ImageSize(request *ImageRequest) (string, error) {
	options, err := ParseNanoBanana3ImageOptions(request)
	return options.BillingSize, err
}

func ParseNanoBanana3ImageOptions(request *ImageRequest) (NanoBanana3ImageOptions, error) {
	var result NanoBanana3ImageOptions
	if request == nil {
		return result, fmt.Errorf("缺少 Nano Banana 3 请求")
	}
	if request.N != nil && *request.N != 1 {
		return result, fmt.Errorf("Nano Banana 3 的图像接口每次支持一张输出")
	}
	if len(request.Mask) > 0 && string(request.Mask) != "null" {
		return result, fmt.Errorf("Nano Banana 3 的遮罩编辑暂未开放")
	}
	if request.Stream != nil && *request.Stream {
		return result, fmt.Errorf("Nano Banana 3 的图像接口暂不支持流式输出")
	}
	var generation struct {
		ImageConfig    json.RawMessage       `json:"imageConfig"`
		ThinkingConfig *GeminiThinkingConfig `json:"thinkingConfig"`
		ResponseFormat struct {
			Image NanoBanana3ImageConfig `json:"image"`
		} `json:"responseFormat"`
		CandidateCount *int `json:"candidateCount"`
	}
	var response struct {
		Image NanoBanana3ImageConfig `json:"image"`
	}
	var extra struct {
		Google struct {
			ImageConfig struct {
				AspectRatio string `json:"aspect_ratio"`
				ImageSize   string `json:"image_size"`
			} `json:"image_config"`
		} `json:"google"`
	}
	if len(request.GenerationConfig) > 0 && json.Unmarshal(request.GenerationConfig, &generation) != nil ||
		len(request.ResponseFormatObj) > 0 && json.Unmarshal(request.ResponseFormatObj, &response) != nil ||
		len(request.ExtraBody) > 0 && json.Unmarshal(request.ExtraBody, &extra) != nil {
		return result, fmt.Errorf("Nano Banana 3 图像配置格式无效")
	}
	if generation.CandidateCount != nil && *generation.CandidateCount != 1 {
		return result, fmt.Errorf("Nano Banana 3 的图像接口每次支持一个候选结果")
	}
	if len(generation.ImageConfig) > 0 {
		imageConfigDecoder := json.NewDecoder(strings.NewReader(string(generation.ImageConfig)))
		imageConfigDecoder.DisallowUnknownFields()
		if err := imageConfigDecoder.Decode(&result.ImageConfig); err != nil {
			return result, fmt.Errorf("Nano Banana 3 图像配置含不支持的选项")
		}
	}
	var err error
	result.ImageConfig.ImageSize, err = singleNanoBanana3Option("尺寸",
		request.ImageSize, request.Resolution, result.ImageConfig.ImageSize,
		response.Image.ImageSize, generation.ResponseFormat.Image.ImageSize, extra.Google.ImageConfig.ImageSize)
	if err != nil {
		return result, err
	}
	result.ImageConfig.AspectRatio, err = singleNanoBanana3Option("画幅",
		request.AspectRatio, result.ImageConfig.AspectRatio,
		response.Image.AspectRatio, generation.ResponseFormat.Image.AspectRatio, extra.Google.ImageConfig.AspectRatio)
	if err != nil {
		return result, err
	}
	if size := strings.TrimSpace(request.Size); size != "" && !strings.EqualFold(size, "auto") && result.ImageConfig.ImageSize == "" {
		if strings.Contains(size, ":") {
			result.ImageConfig.AspectRatio, err = singleNanoBanana3Option("画幅", result.ImageConfig.AspectRatio, size)
		} else {
			result.ImageConfig.ImageSize = normalizeNanoBanana3Size(size)
		}
		if err != nil {
			return result, err
		}
	}
	result.BillingSize, err = nanoBanana3BillingSize(result.ImageConfig.ImageSize, result.ImageConfig.AspectRatio)
	if err != nil {
		return result, err
	}
	if len(request.Background) > 0 {
		var background string
		if err := json.Unmarshal(request.Background, &background); err != nil {
			return result, fmt.Errorf("Nano Banana 3 背景格式无效")
		}
		result.ImageConfig.Background, err = singleNanoBanana3Option("背景", result.ImageConfig.Background, background)
		if err != nil {
			return result, err
		}
	}
	if err := normalizeNanoBanana3OutputOptions(&result.ImageConfig, request.OutputFormat); err != nil {
		return result, err
	}
	if IsNanoBanana3SpecialModel(request.Model) {
		if _, err := NanoBanana3PriceForModel(request.Model, result.BillingSize); err != nil {
			return result, err
		}
		switch result.ImageConfig.ImageSize {
		case "", "1K", "2K", "4K":
		default:
			return result, fmt.Errorf("banana 3特价支持 1K、2K 和 4K 预设")
		}
		if result.ImageConfig.AspectRatio != "" && result.ImageConfig.AspectRatio != "1:1" {
			return result, fmt.Errorf("banana 3特价当前支持 1:1 画幅")
		}
		result.ImageConfig.AspectRatio = "1:1"
		if result.ImageConfig.Background == "TRANSPARENT" {
			return result, fmt.Errorf("banana 3特价暂不支持透明背景")
		}
	}
	if generation.ThinkingConfig != nil {
		config := generation.ThinkingConfig
		if config.IncludeThoughts || config.ThinkingBudget != nil {
			return result, fmt.Errorf("Nano Banana 3 图像接口仅接受思考级别")
		}
		switch strings.ToUpper(strings.TrimSpace(config.ThinkingLevel)) {
		case "MINIMAL", "MEDIUM", "HIGH":
			result.ThinkingConfig = &GeminiThinkingConfig{ThinkingLevel: strings.ToUpper(strings.TrimSpace(config.ThinkingLevel))}
		default:
			return result, fmt.Errorf("Nano Banana 3 思考级别只支持 MINIMAL、MEDIUM 或 HIGH")
		}
	}
	return result, nil
}

func singleNanoBanana3Option(label string, values ...string) (string, error) {
	var selected string
	for _, value := range values {
		value = normalizeNanoBanana3Size(value)
		if value == "" || value == "AUTO" {
			continue
		}
		if selected != "" && selected != value {
			return "", fmt.Errorf("Nano Banana 3 的%s参数不一致", label)
		}
		selected = value
	}
	return selected, nil
}

func normalizeNanoBanana3Size(value string) string {
	return strings.ReplaceAll(strings.ToUpper(strings.TrimSpace(value)), "X", "x")
}

func nanoBanana3BillingSize(size, aspectRatio string) (string, error) {
	switch aspectRatio {
	case "", "1:1", "3:2", "2:3", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9", "1:4", "4:1", "1:8", "8:1":
	default:
		return "", fmt.Errorf("Nano Banana 3 不支持该画幅")
	}
	if size == "" {
		return "1K", nil
	}
	if strings.Contains(size, "x") {
		w, h, found := strings.Cut(size, "x")
		width, wErr := strconv.Atoi(w)
		height, hErr := strconv.Atoi(h)
		if !found || wErr != nil || hErr != nil || width < 1 || height < 1 || width > 8192 || height > 8192 ||
			width*height < 512*512 || width*height > 2048*2048 || width > 8*height || height > 8*width {
			return "", fmt.Errorf("Nano Banana 3 自定义尺寸需要 26 万至 419 万像素，宽高比在 1:8 至 8:1 之间")
		}
		if aspectRatio != "" {
			return "", fmt.Errorf("Nano Banana 3 的自定义像素尺寸不能和预设画幅同时使用")
		}
		if width*height > 1024*1024 {
			return "", fmt.Errorf("Nano Banana 3 暂只开放 1048576 像素以内的自定义尺寸")
		}
		return "1K", nil
	}
	_, err := NanoBanana3PriceCNY(size)
	return size, err
}

func normalizeNanoBanana3OutputOptions(config *NanoBanana3ImageConfig, rawFormat json.RawMessage) error {
	if raw := strings.TrimSpace(config.Background); raw != "" {
		config.Background = strings.ToUpper(raw)
		if config.Background != "TRANSPARENT" && config.Background != "OPAQUE" {
			return fmt.Errorf("Nano Banana 3 背景只支持透明或不透明")
		}
	}
	if len(rawFormat) > 0 || config.Background == "TRANSPARENT" {
		if config.ImageOutputOptions == nil {
			config.ImageOutputOptions = &NanoBanana3OutputOptions{}
		}
	}
	if len(rawFormat) > 0 {
		var format string
		if err := json.Unmarshal(rawFormat, &format); err != nil {
			return fmt.Errorf("Nano Banana 3 输出格式无效")
		}
		switch strings.ToLower(strings.TrimSpace(format)) {
		case "auto", "":
		case "png", "jpeg", "jpg":
			mimeType := "image/" + strings.ReplaceAll(strings.ToLower(strings.TrimSpace(format)), "jpg", "jpeg")
			if opt := config.ImageOutputOptions; opt.MimeType != "" && opt.MimeType != mimeType {
				return fmt.Errorf("Nano Banana 3 的输出格式参数不一致")
			}
			config.ImageOutputOptions.MimeType = mimeType
		default:
			return fmt.Errorf("Nano Banana 3 输出格式只支持 PNG 或 JPEG")
		}
	}
	if opt := config.ImageOutputOptions; opt != nil {
		opt.MimeType = strings.ToLower(strings.TrimSpace(opt.MimeType))
		if config.Background == "TRANSPARENT" {
			if opt.MimeType != "" && opt.MimeType != "image/png" {
				return fmt.Errorf("Nano Banana 3 透明背景只支持 PNG")
			}
			opt.MimeType = "image/png"
		}
		switch opt.MimeType {
		case "", "image/png", "image/jpeg":
		default:
			return fmt.Errorf("Nano Banana 3 输出格式只支持 PNG 或 JPEG")
		}
		if v := opt.CompressionQuality; v != nil && (opt.MimeType != "image/jpeg" || *v < 0 || *v > 100) {
			return fmt.Errorf("Nano Banana 3 JPEG 压缩质量应在 0 到 100 之间")
		}
	}
	return nil
}
