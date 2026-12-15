package gemini

import (
	"bytes"
	"encoding/base64"
	"errors"
	"fmt"
	"image"
	_ "image/jpeg"
	"image/png"
	"math"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

// An 8K transparent PNG can exceed 96 MiB once wrapped in Gemini JSON/base64.
func nanoBanana3ResponseLimit(c *gin.Context, request dto.Request) int64 {
	if imageRequest, ok := helper.NanoBanana3PricingRequest(c, request); ok {
		if size, err := dto.NanoBanana3ImageSize(imageRequest); err == nil && size == "8K" {
			return 160 * 1024 * 1024
		}
	}
	return 96 * 1024 * 1024
}

func convertNanoBanana3ImageRequest(c *gin.Context, request dto.ImageRequest) (*dto.GeminiChatRequest, error) {
	options, err := dto.ParseNanoBanana3ImageOptions(&request)
	if err != nil {
		return nil, err
	}
	converted, err := convertGeminiImagePreviewRequest(c, request)
	if err != nil {
		return nil, err
	}

	return converted, configureNanoBanana3ImageRequest(converted, options)
}

func configureNanoBanana3ImageRequest(request *dto.GeminiChatRequest, options dto.NanoBanana3ImageOptions) error {
	// Keep the outbound inline request below 20 MiB after Base64 expansion.
	var refs, bytes int
	for _, content := range request.Contents {
		for _, part := range content.Parts {
			if part.FileData != nil || part.FunctionCall != nil || part.FunctionResponse != nil || part.ExecutableCode != nil || part.CodeExecutionResult != nil {
				return errors.New("Nano Banana 3 图像接口只接受文字和内联图片素材")
			}
			if part.InlineData == nil {
				continue
			}
			inline := part.InlineData
			if !strings.HasPrefix(inline.MimeType, "image/") {
				return errors.New("Nano Banana 3 图像接口只接受图片素材")
			}
			refs++
			bytes += base64.StdEncoding.DecodedLen(len(inline.Data))
			if refs > dto.NanoBanana3MaxImages || bytes > dto.NanoBanana3ReferenceBytes {
				return errors.New("Nano Banana 3 最多接受 14 张参考图，图片合计不超过 14 MiB")
			}
		}
	}

	if options.ImageConfig.ImageSize == "" {
		options.ImageConfig.ImageSize = options.BillingSize
	}
	imageConfig, err := common.Marshal(options.ImageConfig)
	if err != nil {
		return err
	}
	// The channel currently has an audited per-image price and supports one
	// image. Keep the candidate count fixed and omit unsupported sampling
	// parameters that general chat conversion might otherwise set.
	request.GenerationConfig = dto.GeminiChatGenerationConfig{
		ResponseModalities: []string{"IMAGE"},
		ThinkingConfig:     options.ThinkingConfig,
		ImageConfig:        imageConfig,
	}
	request.Tools = nil
	return nil
}

func ValidateNanoBanana3ImageData(c *gin.Context, request *dto.ImageRequest, response dto.GeminiChatResponse) ([]dto.ImageData, error) {
	return validateNanoBanana3ImageData(c, request, response, false)
}

func validateNanoBanana3ImageData(c *gin.Context, request *dto.ImageRequest, response dto.GeminiChatResponse, allowPNGConversion bool) ([]dto.ImageData, error) {
	var images []dto.ImageData
	for _, candidate := range response.Candidates {
		for _, part := range candidate.Content.Parts {
			if part.InlineData == nil || part.Thought {
				continue
			}
			inline := part.InlineData
			if !strings.EqualFold(inline.MimeType, "image/png") && !strings.EqualFold(inline.MimeType, "image/jpeg") {
				continue
			}
			images = append(images, dto.ImageData{B64Json: strings.TrimSpace(inline.Data)})
		}
	}
	if len(images) != 1 {
		return nil, errors.New("Nano Banana 3 未返回一张可用图片")
	}

	options, err := dto.ParseNanoBanana3ImageOptions(request)
	if err != nil {
		return nil, err
	}
	config, format, err := image.DecodeConfig(base64.NewDecoder(base64.StdEncoding, strings.NewReader(images[0].B64Json)))
	if err != nil || !nanoBanana3OutputFitsRequest(config, options) {
		return nil, errors.New("Nano Banana 3 返回的图片尺寸与请求不符")
	}
	if dto.IsNanoBanana3SpecialModel(request.Model) {
		target := map[string]int{"1K": 1024, "2K": 2048, "4K": 4096}[options.BillingSize]
		if config.Width != target || config.Height != target {
			return nil, errors.New("banana 3特价返回的图片尺寸与请求不符")
		}
	}
	if format != "png" && format != "jpeg" {
		return nil, errors.New("Nano Banana 3 返回的图片格式与请求不符")
	}
	requested := options.ImageConfig.ImageOutputOptions
	transparent := options.ImageConfig.Background == "TRANSPARENT"
	convertToPNG := requested != nil && requested.MimeType == "image/png" && format == "jpeg" && allowPNGConversion && !transparent
	if requested != nil && requested.MimeType != "" && requested.MimeType != "image/"+format && !convertToPNG {
		return nil, errors.New("Nano Banana 3 返回的图片格式与请求不符")
	}
	if dto.IsNanoBanana3SpecialModel(request.Model) || options.BillingSize == "8K" || transparent || convertToPNG {
		decoded, _, err := image.Decode(base64.NewDecoder(base64.StdEncoding, strings.NewReader(images[0].B64Json)))
		if err != nil {
			return nil, errors.New("Nano Banana 3 返回的图片不完整")
		}
		if transparent {
			alpha, ok := decoded.(interface{ Opaque() bool })
			if !ok || alpha.Opaque() {
				return nil, errors.New("Nano Banana 3 返回的图片缺少透明像素")
			}
		}
		if convertToPNG {
			images[0].B64Json, err = nanoBanana3EncodePNG(decoded, nanoBanana3ResponseLimit(c, request))
			if err != nil {
				return nil, err
			}
			format = "png"
		}
	}
	service.RecordNanoBanana3ImageOutput(c, options.BillingSize, len(images), config.Width, config.Height, format)
	return images, nil
}

func nanoBanana3EncodePNG(decoded image.Image, responseLimit int64) (string, error) {
	var output bytes.Buffer
	encoder := png.Encoder{CompressionLevel: png.BestSpeed}
	if err := encoder.Encode(&output, decoded); err != nil {
		return "", errors.New("Nano Banana 3 无法转换为 PNG")
	}
	if int64(base64.StdEncoding.EncodedLen(output.Len())) > responseLimit {
		return "", errors.New("Nano Banana 3 转换后的图片过大")
	}
	return base64.StdEncoding.EncodeToString(output.Bytes()), nil
}

func nanoBanana3OutputFitsRequest(config image.Config, options dto.NanoBanana3ImageOptions) bool {
	if config.Width <= 0 || config.Height <= 0 || config.Width > 24576 || config.Height > 24576 {
		return false
	}
	if strings.Contains(options.ImageConfig.ImageSize, "x") {
		return options.ImageConfig.ImageSize == fmt.Sprintf("%dx%d", config.Width, config.Height)
	}
	// Allow source-preserving edits and shape rounding while rejecting silent
	// provider downgrades between the billed resolution tiers.
	pixels := config.Width * config.Height
	switch options.BillingSize {
	case "1K":
		return pixels <= 2*1024*1024
	case "2K":
		return pixels >= 3*1024*1024 && pixels <= 5*1024*1024
	case "4K":
		return pixels >= 12*1024*1024 && pixels <= 17*1024*1024
	case "8K":
		// This provider targets 8192² pixels across presets. 8:1 produced
		// 22528×2816, 16:9 produced 10880×6120, and a square was 8192×8192.
		if pixels < 60*1024*1024 || pixels > 68*1024*1024 {
			return false
		}
		if options.ImageConfig.AspectRatio == "" {
			return true
		}
		w, h, _ := strings.Cut(options.ImageConfig.AspectRatio, ":")
		numerator, _ := strconv.Atoi(w)
		denominator, _ := strconv.Atoi(h)
		// Some presets round dimensions to multiples of 16. Allow 1% drift.
		expected := float64(numerator) / float64(denominator)
		actual := float64(config.Width) / float64(config.Height)
		return math.Abs(actual/expected-1) <= 0.01
	}
	return false
}
