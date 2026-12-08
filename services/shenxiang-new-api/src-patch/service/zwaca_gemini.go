package service

import "strings"

func IsZwacaGeminiModel(modelName string) bool {
	switch strings.ToLower(strings.TrimSpace(modelName)) {
	case "gemini-4-neon", "gemini-4-argon", "gemini-4-hydrogen",
		"gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.6-flash":
		return true
	default:
		return false
	}
}
