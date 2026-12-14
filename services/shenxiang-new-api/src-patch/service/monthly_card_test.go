package service

import (
	"github.com/QuantumNous/new-api/model"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestMonthlyCardAllowedModelsMatchSubscriptionWhitelist(t *testing.T) {
	allowed := MonthlyCardAllowedModels()
	removedModel := "gpt-5.4-" + "pro"

	require.NotContains(t, allowed, "gpt-5.5")
	require.Contains(t, allowed, "gpt-6-astra")
	require.Contains(t, allowed, "gpt-6-sol")
	require.Contains(t, allowed, "gpt-6.1-sol")
	require.NotContains(t, allowed, "gpt-5.6")
	require.Contains(t, allowed, "gpt-5.4")
	require.Contains(t, allowed, "gpt-5.4-mini")
	require.Contains(t, allowed, "image 2电商商品图快速通道(1.5K)")
	require.NotContains(t, allowed, removedModel)
	require.NotContains(t, allowed, "gpt-image-2")
	require.NotContains(t, allowed, "gpt-image-2-4K")
	require.NotContains(t, allowed, "seedance-2.0-cl-mini")
	require.NotContains(t, allowed, "gpt-5.3-codex-spark")
	require.NotContains(t, allowed, "gpt-5.3-spark")
	require.NotContains(t, allowed, "gpt-5.6-luna")
	require.Contains(t, allowed, "gpt-5.6-terra")
	require.Contains(t, allowed, "gpt-5.6-sol")
	require.Contains(t, allowed, "gpt-5.5-openai-compact")
	require.Contains(t, allowed, "codex-auto-review")

	for _, modelName := range allowed {
		require.True(t, MonthlyCardChannelSupportsModel(modelName), "monthly card should support %s", modelName)
	}
}

func TestMonthlyCardChannelSupportsModelNormalizesCaseAndSpace(t *testing.T) {
	require.True(t, MonthlyCardChannelSupportsModel(" image 2电商商品图快速通道(1.5K) "))
	require.False(t, MonthlyCardChannelSupportsModel(" gpt-image-2-4k "))
}

func TestMonthlyCardChannelSupportsPublicClaudeModelsAtMarketplacePrice(t *testing.T) {
	claudeModels := model.CodexClaudeModels()
	require.Contains(t, claudeModels, "claude-opus-5-5")
	require.Contains(t, claudeModels, "claude-fable-5-1")
	require.Contains(t, claudeModels, "claude-fable-5-2")
	require.Subset(t, MonthlyCardAllowedModels(), claudeModels)
	for _, modelName := range claudeModels {
		require.True(t, MonthlyCardClaudeSupportsModel(modelName), modelName)
		require.True(t, canUseSubscriptionFundingForModel(true, modelName), modelName)
		require.False(t, MonthlyCardTextSupportsModel(modelName), modelName)
	}
	require.True(t, MonthlyCardClaudeSupportsModel(" CLAUDE-OPUS-5-5 "))
	require.False(t, MonthlyCardClaudeSupportsModel("claude-opus-4-5"))
	require.False(t, MonthlyCardClaudeSupportsModel("claude-sonnet-4-5"))
	require.False(t, MonthlyCardClaudeSupportsModel("claude-fable-5-3"))
	require.False(t, canUseSubscriptionFundingForModel(true, "claude-unpublished-model"))
}

func TestSubscriptionFundingModelGuardOnlyAppliesToMonthlyCardUsers(t *testing.T) {
	require.True(t, canUseSubscriptionFundingForModel(false, "claude-opus-4-6"))
	require.True(t, canUseSubscriptionFundingForModel(true, "gpt-5.5"))
	require.True(t, canUseSubscriptionFundingForModel(true, "gpt-6-astra"))
	require.True(t, canUseSubscriptionFundingForModel(true, "gpt-5.6"))
	require.False(t, canUseSubscriptionFundingForModel(true, "gpt-5.6-luna"))
	require.True(t, canUseSubscriptionFundingForModel(true, "gpt-5.6-terra"))
	require.True(t, canUseSubscriptionFundingForModel(true, "gpt-5.6-sol"))
	require.True(t, canUseSubscriptionFundingForModel(true, "image 2电商商品图快速通道(1.5K)"))
	require.True(t, canUseSubscriptionFundingForModel(true, "claude-opus-4-6"))
	require.True(t, canUseSubscriptionFundingForModel(true, " GEMINI-4-NEON "))
	require.False(t, canUseSubscriptionFundingForModel(true, "gemini-4-argon"))
	require.False(t, canUseSubscriptionFundingForModel(true, "seedance-2.0-cl-mini"))
}

func TestMonthlyCardAllowedModelsReturnsCopy(t *testing.T) {
	models := MonthlyCardAllowedModels()
	require.NotEmpty(t, models)

	models[0] = "claude-unpublished-model"

	require.False(t, MonthlyCardChannelSupportsModel("claude-unpublished-model"))
	require.NotContains(t, MonthlyCardAllowedModels(), "claude-unpublished-model")
}
