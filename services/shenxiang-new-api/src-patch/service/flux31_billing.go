package service

import "github.com/gin-gonic/gin"

const flux31OutputKey = "flux31_verified_output"

func RecordFlux31ImageOutput(c *gin.Context) {
	c.Set(flux31OutputKey, true)
}
