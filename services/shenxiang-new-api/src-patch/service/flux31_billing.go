package service

import (
	"github.com/gin-gonic/gin"
	"image"
)

const flux31OutputKey = "flux31_verified_output"

func RecordFlux31ImageOutput(c *gin.Context, size image.Point) {
	c.Set(flux31OutputKey, size)
}
