package gemini

import (
	"bytes"
	"encoding/base64"
	"errors"
	"fmt"
	"image"
	"image/jpeg"
	"image/png"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

const nanoBanana3ResponseBytes = 96 * 1024 * 1024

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
			if options.BillingSize == "8K" {
				return errors.New("Nano Banana 3 的 8K 暂不支持参考图")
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
	if options.BillingSize == "8K" {
		// This upstream expects only the size and aspect ratio for 8K.
		// The original request still governs validation of the returned JPEG.
		options.ImageConfig.ImageOutputOptions = nil
		options.ImageConfig.Background = ""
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
	if requested := options.ImageConfig.ImageOutputOptions; requested != nil && requested.MimeType != "" && requested.MimeType != "image/"+format {
		if !allowPNGConversion || requested.MimeType != "image/png" || format != "jpeg" || options.ImageConfig.Background == "TRANSPARENT" {
			return nil, errors.New("Nano Banana 3 返回的图片格式与请求不符")
		}
		// The size gate above bounds decoding and prevents converting a downgraded image.
		pngData, err := nanoBanana3JPEGToPNG(images[0].B64Json)
		if err != nil {
			return nil, err
		}
		images[0].B64Json = pngData
	}
	if options.BillingSize == "8K" {
		data, err := base64.StdEncoding.DecodeString(images[0].B64Json)
		if err != nil {
			return nil, errors.New("Nano Banana 3 返回的 8K JPEG 图片不完整")
		}
		if _, err := jpeg.Decode(bytes.NewReader(data)); err != nil {
			return nil, errors.New("Nano Banana 3 返回的 8K JPEG 图片不完整")
		}
	}
	service.RecordNanoBanana3ImageOutput(c, options.BillingSize, len(images))
	return images, nil
}

func nanoBanana3JPEGToPNG(data string) (string, error) {
	decoded, err := jpeg.Decode(base64.NewDecoder(base64.StdEncoding, strings.NewReader(data)))
	if err != nil {
		return "", errors.New("Nano Banana 3 返回的图片格式与请求不符")
	}
	var output bytes.Buffer
	encoder := png.Encoder{CompressionLevel: png.BestSpeed}
	if err := encoder.Encode(&output, decoded); err != nil {
		return "", errors.New("Nano Banana 3 无法转换为 PNG")
	}
	if base64.StdEncoding.EncodedLen(output.Len()) > nanoBanana3ResponseBytes {
		return "", errors.New("Nano Banana 3 转换后的图片过大")
	}
	return base64.StdEncoding.EncodeToString(output.Bytes()), nil
}

func nanoBanana3OutputFitsRequest(config image.Config, options dto.NanoBanana3ImageOptions) bool {
	if config.Width <= 0 || config.Height <= 0 || config.Width > 16384 || config.Height > 16384 {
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
		return config.Width == dto.NanoBanana3EightKPixels && config.Height == dto.NanoBanana3EightKPixels
	}
	return false
}
