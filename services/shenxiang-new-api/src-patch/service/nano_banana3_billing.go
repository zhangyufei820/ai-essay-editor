package service

import (
	"github.com/QuantumNous/new-api/dto"
	"github.com/gin-gonic/gin"
)

const nanoBanana3OutputKey = "nano_banana3_verified_output"

type nanoBanana3Output struct {
	resolution string
	count      int
}

func RecordNanoBanana3ImageOutput(c *gin.Context, resolution string, count int) {
	if c != nil {
		c.Set(nanoBanana3OutputKey, nanoBanana3Output{resolution: resolution, count: count})
	}
}

func getNanoBanana3Output(c *gin.Context) (nanoBanana3Output, bool) {
	value, _ := c.Get(nanoBanana3OutputKey)
	output, ok := value.(nanoBanana3Output)
	return output, ok && output.count == 1
}

func injectNanoBanana3BillingAudit(output nanoBanana3Output, other map[string]interface{}, chargedQuota int) {
	other["banana3_price_version"] = dto.NanoBanana3PriceVersion
	other["image_resolution"] = output.resolution
	other["image_output_count"] = output.count
	other["charged_quota"] = chargedQuota
	if output.resolution == "8K" {
		// The relay records an 8K output only after decoding the exact JPEG size.
		other["banana3_price_version"] = dto.NanoBanana3EightKPriceVersion
		other["image_width"] = dto.NanoBanana3EightKPixels
		other["image_height"] = dto.NanoBanana3EightKPixels
		other["image_format"] = "jpeg"
	}
}
