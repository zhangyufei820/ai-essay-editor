package helper

import (
	"encoding/json"
	"errors"
	"net/url"
	"strings"

	"github.com/QuantumNous/new-api/dto"
	"github.com/gin-gonic/gin"
)

// HydrateNanoBanana3Multipart runs before pricing. The base OpenAI multipart
// parser only reads "size", so resolving these fields in the adaptor alone
// would allow the reserved tier and the submitted image size to disagree.
func HydrateNanoBanana3Multipart(c *gin.Context, request *dto.ImageRequest) error {
	if c == nil || c.Request == nil || request == nil || !strings.Contains(c.Request.Header.Get("Content-Type"), gin.MIMEMultipartPOSTForm) {
		return nil
	}
	values := c.Request.PostForm
	if form := c.Request.MultipartForm; form != nil {
		if len(form.File["mask"]) > 0 {
			return errors.New("Nano Banana 3 的遮罩编辑暂未开放")
		}
		if len(values) == 0 {
			values = url.Values(form.Value)
		}
	}
	if values.Get("mask") != "" {
		return errors.New("Nano Banana 3 的遮罩编辑暂未开放")
	}
	request.Resolution = strings.TrimSpace(values.Get("resolution"))
	request.ImageSize = strings.TrimSpace(values.Get("image_size"))
	request.AspectRatio = strings.TrimSpace(values.Get("aspect_ratio"))
	request.ResponseFormat = strings.TrimSpace(values.Get("response_format"))
	for key, field := range map[string]*json.RawMessage{
		"generationConfig": &request.GenerationConfig,
		"responseFormat":   &request.ResponseFormatObj,
		"extra_body":       &request.ExtraBody,
	} {
		if value := strings.TrimSpace(values.Get(key)); value != "" {
			*field = json.RawMessage(value)
		}
	}
	if background := strings.TrimSpace(values.Get("background")); background != "" {
		request.Background, _ = json.Marshal(background)
	}
	if format := strings.TrimSpace(values.Get("output_format")); format != "" {
		if json.Valid([]byte(format)) {
			request.OutputFormat = json.RawMessage(format)
		} else {
			request.OutputFormat, _ = json.Marshal(format)
		}
	}
	return nil
}

const nanoBanana3PricingKey = "nano_banana3_normalized_request"

// SetNanoBanana3PricingRequest lets another protocol use the same image
// contract after that protocol's selected settings have been validated.
func SetNanoBanana3PricingRequest(c *gin.Context, request *dto.ImageRequest) {
	c.Set(nanoBanana3PricingKey, request)
}

func NanoBanana3PricingRequest(c *gin.Context, request dto.Request) (*dto.ImageRequest, bool) {
	if imageRequest, ok := request.(*dto.ImageRequest); ok && imageRequest != nil {
		return imageRequest, true
	}
	if value, exists := c.Get(nanoBanana3PricingKey); exists {
		if imageRequest, ok := value.(*dto.ImageRequest); ok && imageRequest != nil {
			return imageRequest, true
		}
	}
	return nil, false
}
