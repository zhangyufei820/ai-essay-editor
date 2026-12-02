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
	groups := make(map[string]string)
	seen := make(map[[2]string]bool)
	for _, route := range routes {
		key := [2]string{route.Model, route.ChannelTag}
		if route.Model == "" || route.Group == "" || route.ChannelTag == "" ||
			!validCodexClaudeTransport(route) ||
			seen[key] || (groups[route.Model] != "" && groups[route.Model] != route.Group) {
			panic("invalid or duplicate Codex Claude route: " + route.Model)
		}
		seen[key] = true
		groups[route.Model] = route.Group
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
		if !slices.Contains(models, route.Model) {
			models = append(models, route.Model)
		}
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

func codexClaudeRouteForChannel(group, modelName, channelTag string) (CodexClaudeRoute, bool) {
	for _, route := range codexClaudeRoutes {
		if route.Model == modelName && route.Group == group && route.ChannelTag == channelTag {
			return route, true
		}
	}
	return CodexClaudeRoute{}, false
}

func IsCodexClaudeChatChannel(group, modelName, channelTag string) bool {
	route, ok := codexClaudeRouteForChannel(group, modelName, channelTag)
	return ok && route.Protocol == "chat"
}

func IsCodexClaudeMessagesChannel(group, modelName, channelTag string) bool {
	route, ok := codexClaudeRouteForChannel(group, modelName, channelTag)
	return ok && route.Protocol == "messages"
}
