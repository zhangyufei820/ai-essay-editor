package model

import (
	_ "embed"
	"encoding/json"
	"slices"

	"github.com/QuantumNous/new-api/constant"
)

type CodexClaudeRoute struct {
	Model       string `json:"model"`
	Group       string `json:"group"`
	ChannelTag  string `json:"channel_tag"`
	ChannelType int    `json:"channel_type"`
	Protocol    string `json:"protocol"`
}

//go:embed codex_claude_routes.json
var codexClaudeRoutesJSON []byte

var codexClaudeRoutes = loadCodexClaudeRoutes()

func loadCodexClaudeRoutes() []CodexClaudeRoute {
	var routes []CodexClaudeRoute
	if err := json.Unmarshal(codexClaudeRoutesJSON, &routes); err != nil {
		panic("invalid Codex Claude routes: " + err.Error())
	}
	seen := make(map[string]bool, len(routes))
	for _, route := range routes {
		if route.Model == "" || route.Group == "" || route.ChannelTag == "" ||
			!validCodexClaudeTransport(route) ||
			seen[route.Model] {
			panic("invalid or duplicate Codex Claude route: " + route.Model)
		}
		seen[route.Model] = true
	}
	return routes
}

func validCodexClaudeTransport(route CodexClaudeRoute) bool {
	switch route.Protocol {
	case "chat":
		return route.ChannelType == constant.ChannelTypeOpenAI
	case "messages":
		return route.ChannelType == constant.ChannelTypeOpenAI || route.ChannelType == constant.ChannelTypeAnthropic
	default:
		return false
	}
}

func CodexClaudeRoutes() []CodexClaudeRoute {
	return slices.Clone(codexClaudeRoutes)
}

func CodexClaudeModels() []string {
	models := make([]string, 0, len(codexClaudeRoutes))
	for _, route := range codexClaudeRoutes {
		models = append(models, route.Model)
	}
	return models
}

func CodexClaudeRouteForModel(modelName string) (CodexClaudeRoute, bool) {
	for _, route := range codexClaudeRoutes {
		if route.Model == modelName {
			return route, true
		}
	}
	return CodexClaudeRoute{}, false
}

func IsCodexClaudeChatChannel(group, modelName, channelTag string) bool {
	route, ok := CodexClaudeRouteForModel(modelName)
	return ok && route.Group == group && route.ChannelTag == channelTag && route.Protocol == "chat"
}

func IsCodexClaudeMessagesChannel(group, modelName, channelTag string) bool {
	route, ok := CodexClaudeRouteForModel(modelName)
	return ok && route.Group == group && route.ChannelTag == channelTag && route.Protocol == "messages"
}
