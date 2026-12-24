package controller

import (
	"regexp"
	"slices"
	"sort"
	"strings"

	"github.com/gin-gonic/gin"
)

const preferredCodexModel = "gpt-6.1-sol"

var codexReviewerPriority = []string{"codex-auto-review", "gpt-5.6-sol", "gpt-6.2-sol"}

var (
	codexClientVersion = regexp.MustCompile(`^[0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}(?:-[A-Za-z0-9.-]{1,32})?$`)
	codexGPTModel      = regexp.MustCompile(`^gpt-[0-9][A-Za-z0-9_.-]*$`)
	codexClaudeModel   = regexp.MustCompile(`^claude-(opus|sonnet|haiku|fable)-([0-9]+(?:-[0-9]{1,2})?)(?:-[0-9]{8})?$`)
	codexGeminiNames   = map[string]string{
		"gemini-4-neon":     "Gemini 4 Neon",
		"gemini-4-argon":    "Gemini 4 Argon",
		"gemini-4-hydrogen": "Gemini 4 Hydrogen",
		"gemini-3.8-flash":  "Gemini 3.8 Flash",
		"gemini-3.7-flash":  "Gemini 3.7 Flash",
		"gemini-3.6-flash":  "Gemini 3.6 Flash",
	}
)

// Match the model capabilities in the Classic offline Codex catalog.
func buildCodexNativeModels(visibleNames []string) []gin.H {
	names := append([]string(nil), visibleNames...)
	sort.SliceStable(names, func(i, j int) bool {
		if (names[i] == preferredCodexModel) != (names[j] == preferredCodexModel) {
			return names[i] == preferredCodexModel
		}
		return names[i] < names[j]
	})
	catalog := make([]gin.H, 0, len(names))
	reviewer := ""
	for _, candidate := range codexReviewerPriority {
		if slices.Contains(names, candidate) {
			reviewer = candidate
			break
		}
	}
	for _, name := range names {
		model := codexNativeModel(name)
		if model != nil {
			model["priority"] = len(catalog)
			if reviewer != "" {
				model["auto_review_model_override"] = reviewer
			}
			catalog = append(catalog, model)
		}
	}
	return catalog
}

func codexNativeModel(name string) gin.H {
	claude := codexClaudeModel.FindStringSubmatch(name)
	gemini := codexGeminiNames[name]
	gpt := codexGPTModel.MatchString(name) || name == "codex-auto-review"
	if !gpt && claude == nil && gemini == "" {
		return nil
	}
	displayName := name
	contextWindow := 272000
	if claude != nil {
		family := strings.ToUpper(claude[1][:1]) + claude[1][1:]
		displayName = "Claude " + family + " " + strings.ReplaceAll(claude[2], "-", ".")
		contextWindow = 128000
	} else if gemini != "" {
		displayName = gemini
		contextWindow = 32000
	}
	efforts := []string{}
	switch name {
	case "gpt-6.3-astra":
		efforts = []string{"low", "medium", "high", "xhigh", "max"}
	case "claude-opus-4-6", "claude-opus-4-7", "claude-opus-4-8", "claude-opus-5", "claude-opus-5-5", "claude-opus-5-6",
		"claude-sonnet-4-6", "claude-sonnet-5", "claude-sonnet-5-5":
		efforts = []string{"low", "medium", "high", "xhigh", "max"}
	case "claude-haiku-4-5-20251001", "gemini-4-neon", "gemini-4-hydrogen",
		"gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.6-flash":
		efforts = []string{"low", "medium", "high"}
	default:
		if gpt {
			efforts = []string{"low", "medium", "high"}
		}
	}
	levels := make([]gin.H, 0, len(efforts))
	for _, effort := range efforts {
		levels = append(levels, gin.H{"effort": effort, "description": effort})
	}
	modalities := []string{"text"}
	if gpt || name == "claude-opus-5-5" {
		modalities = append(modalities, "image")
	}
	result := gin.H{
		"slug":                         name,
		"display_name":                 displayName,
		"description":                  displayName,
		"visibility":                   "list",
		"supported_in_api":             true,
		"shell_type":                   "shell_command",
		"base_instructions":            "You are Codex, a coding assistant. Use the available tools to carry out the user’s request and verify your work.",
		"supported_reasoning_levels":   levels,
		"supports_reasoning_summaries": claude != nil && len(efforts) > 0,
		"support_verbosity":            false,
		"supports_parallel_tool_calls": gpt,
		"supports_search_tool":         false,
		"truncation_policy":            gin.H{"mode": "tokens", "limit": 10000},
		"experimental_supported_tools": []string{},
		"input_modalities":             modalities,
		"context_window":               contextWindow,
	}
	if len(efforts) > 0 {
		result["default_reasoning_level"] = "medium"
		if name == "gemini-4-hydrogen" {
			// Match the default used by the Hydrogen Chat Completions bridge.
			result["default_reasoning_level"] = "low"
		}
	}
	if name == "gpt-6.3-astra" {
		result["multi_agent_reasoning_effort"] = "max"
	}
	if gpt {
		result["apply_patch_tool_type"] = "freeform"
	}
	return result
}
