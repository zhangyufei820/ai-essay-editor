package service

import (
	"context"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	"github.com/stretchr/testify/require"
)

func TestSystemTokenProfilesIncludesCallablePublicVideoModels(t *testing.T) {
	var videoModels []string
	for _, profile := range SystemTokenProfiles() {
		if profile.Mode == "video" {
			videoModels = profile.Models
			break
		}
	}

	require.Equal(t, []string{
		"moon-video-2.5-480p",
		"moon-video-2.5-720p",
		"grok-video-super-720p",
		"seedance-2.0-ld-17",
		"seedance-sd2-fast-720p",
		"grok-video-1.5",
		"grok-video-1.5-1080p",
		"grok4.6视频",
	}, videoModels)
	require.NotContains(t, videoModels, "seedance-2.0")
	require.NotContains(t, videoModels, "seedance-nsfw")
	require.NotContains(t, videoModels, "seedance-2.0-kz-fast")
	require.NotContains(t, videoModels, "seedance-2.0-cl-fast")
	require.NotContains(t, videoModels, "seedance-2.0-cl")
}

func TestSystemTokenProfilesImageModelsDoNotExposeSupplierModel(t *testing.T) {
	var imageModels []string
	for _, profile := range SystemTokenProfiles() {
		if profile.Mode == "image" {
			imageModels = profile.Models
			break
		}
	}

	require.Equal(t, []string{
		"gpt-image-2-4K",
		"特价 image-2",
		"官转image 2稳定",
		"grok-imagine-image",
		"grok 4.6图片",
		"banana-2",
		"gemini-3-pro-image-preview",
		"gemini-3.1-flash-image",
		"gemini-3-pro-image",
		"gpt-image-2.5-flare",
		"gpt-image-2.5-sunburst",
		"ecommerce-banana-2",
		"image 2电商商品图快速通道(1.5K)",
		UpscalePrecisionModel,
		UpscaleCreativeModel,
	}, imageModels)
	require.NotContains(t, imageModels, "geek2api-image-2")
	require.NotContains(t, imageModels, InternalDiscountImage2ModelName)
}

func TestSystemTokenBanana3RequiresPublishedImageRoute(t *testing.T) {
	setupGrok45EntitlementTestDB(t)
	baseURL := "https://api.tu-zi.com"
	mapping := "{}"
	tag := banana3ChannelTag
	channel := model.Channel{
		Status: common.ChannelStatusEnabled, Type: constant.ChannelTypeGemini,
		Name: "test Banana 3", Tag: &tag, Key: "sk-test", BaseURL: &baseURL,
		Group: "internal", ModelMapping: &mapping,
	}
	require.NoError(t, model.DB.Create(&channel).Error)
	ability := model.Ability{ChannelId: channel.Id, Model: dto.NanoBanana3Model, Group: "default", Enabled: true}
	require.NoError(t, model.DB.Create(&ability).Error)
	profile := SystemTokenProfile{Mode: "image", Models: []string{"banana-2"}}
	staged, err := systemTokenModelsWithActiveGemini(model.DB, profile, "default")
	require.NoError(t, err)
	require.Equal(t, []string{"banana-2"}, staged)

	channel.Group = banana3PublicGroups
	channel.Models = dto.NanoBanana3Model
	require.NoError(t, model.DB.Save(&channel).Error)
	published, err := systemTokenModelsWithActiveGemini(model.DB, profile, "default")
	require.NoError(t, err)
	require.Equal(t, []string{"banana-2", dto.NanoBanana3Model}, published)
	otherGroup, err := systemTokenModelsWithActiveGemini(model.DB, profile, "special")
	require.NoError(t, err)
	require.Equal(t, []string{"banana-2"}, otherGroup)
}

func TestSystemTokenProfilesCodexTextIncludesPublicImageModels(t *testing.T) {
	var codexModels []string
	for _, profile := range SystemTokenProfiles() {
		if profile.Mode == "codex" {
			codexModels = profile.Models
			break
		}
	}

	require.NotContains(t, codexModels, "gpt-5.5")
	require.NotContains(t, codexModels, "gpt-5.6")
	require.NotContains(t, codexModels, "gpt-5.6-luna")
	require.Contains(t, codexModels, "gpt-5.6-terra")
	require.Contains(t, codexModels, "gpt-5.6-sol")
	require.Contains(t, codexModels, "gpt-6-astra")
	require.Contains(t, codexModels, "gpt-6-sol")
	require.Contains(t, codexModels, "gpt-6.1-sol")
	require.Contains(t, codexModels, "gpt-5.5-openai-compact")
	require.Contains(t, codexModels, "codex-auto-review")
	require.NotContains(t, codexModels, "特价 image-2")
	require.NotContains(t, codexModels, "官转image 2稳定")
	require.Contains(t, codexModels, "image 2电商商品图快速通道(1.5K)")
	require.NotContains(t, codexModels, "gpt-image-2-4K")
	require.NotContains(t, codexModels, "geek2api-image-2")
}

func TestSystemTokenProfilesClaudeModelsMatchExternalChannel(t *testing.T) {
	var claudeModels []string
	var claudeGroup string
	for _, profile := range SystemTokenProfiles() {
		if profile.Mode == "claude" {
			claudeModels = profile.Models
			claudeGroup = profile.Group
			break
		}
	}

	require.Equal(t, []string{
		"claude-fable-5",
		"claude-haiku-4-5-20251001",
		"claude-opus-4-6",
		"claude-opus-4-7",
		"claude-opus-4-8",
		"claude-sonnet-4-6",
		"claude-sonnet-5",
	}, claudeModels)
	require.Equal(t, ClaudeExternalPricingGroupName, claudeGroup)
	require.NotContains(t, claudeModels, "claude-opus-4-5-20251101")
	require.NotContains(t, claudeModels, "claude-sonnet-4-5-20250929")
}

func TestPublicClaudeTokenModelsSupportsTerminalGroup(t *testing.T) {
	terminalModels, terminalOK := PublicClaudeTokenModels(ClaudeTerminalPricingGroupName)
	externalModels, externalOK := PublicClaudeTokenModels(ClaudeExternalPricingGroupName)
	welfareModels, welfareOK := PublicClaudeTokenModels(ClaudeWelfarePricingGroupName)
	welfare001Models, welfare001OK := PublicClaudeTokenModels(ClaudeWelfare001PricingGroupName)

	require.True(t, terminalOK)
	require.True(t, externalOK)
	require.True(t, welfareOK)
	require.True(t, welfare001OK)
	require.Equal(t, externalModels, terminalModels)
	require.Equal(t, externalModels, welfareModels)
	require.Equal(t, externalModels, welfare001Models)
}

func TestPublicClaudeTokenModelsScopesNewModelsToStableGroup(t *testing.T) {
	stableModels, ok := PublicClaudeTokenModels(ClaudeKiroStablePricingGroupName)
	require.True(t, ok)
	newModels := []string{"claude-fable-5-1", "claude-fable-5-2", "claude-opus-5", "claude-opus-5-5", "claude-opus-5-6", "claude-sonnet-5-5"}
	for _, modelName := range newModels {
		require.Contains(t, stableModels, modelName)
	}
	for _, group := range []string{
		ClaudeKiroPricingGroupName, ClaudeTerminalPricingGroupName, ClaudeExternalPricingGroupName,
		ClaudeWelfarePricingGroupName, ClaudeWelfare001PricingGroupName,
	} {
		models, ok := PublicClaudeTokenModels(group)
		require.True(t, ok)
		for _, modelName := range newModels {
			require.NotContains(t, models, modelName)
		}
	}
}

func TestMergeModelLimitsCanonicalizesRawGPTImage2(t *testing.T) {
	limits := mergeModelLimits("gpt-5.5,gpt-image-2,gpt-image-2-4K", []string{"gpt-image-2-4K"})

	require.Equal(t, "gpt-5.5,gpt-image-2-4K", limits)
}

func TestEnsureSystemTokensForCommonUserCreatesPublicProfilesOnly(t *testing.T) {
	setupGrok45EntitlementTestDB(t)
	userID := AdminSystemTokenUserID + 200
	require.NoError(t, model.DB.Create(&model.User{
		Id:       userID,
		Username: "system-token-common-user",
		AffCode:  "system-token-common-user-aff",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
		Group:    "default",
	}).Error)

	result, err := EnsureSystemTokensForUserID(context.Background(), userID)

	require.NoError(t, err)
	require.Equal(t, userID, result.UserID)
	require.Equal(t, 5, result.Created)
	require.Zero(t, result.Updated)
	require.Zero(t, result.Skipped)
	var tokens []model.Token
	require.NoError(t, model.DB.Where("user_id = ?", userID).Order("name").Find(&tokens).Error)
	require.Len(t, tokens, 5)
	for _, token := range tokens {
		require.NotEqual(t, Grok45AdminTokenName, token.Name)
		require.Equal(t, common.TokenStatusEnabled, token.Status)
		require.True(t, token.ModelLimitsEnabled)
		switch token.Name {
		case model.CodexAutoTokenName:
			require.Subset(t, strings.Split(token.ModelLimits, ","), model.CodexClaudeModels())
			require.Contains(t, strings.Split(token.ModelLimits, ","), "gpt-6.2-sol")
			require.Contains(t, strings.Split(token.ModelLimits, ","), Gpt63AstraModelName)
			require.False(t, token.CrossGroupRetry)
		case "星人 Codex 文本令牌":
			require.NotContains(t, token.ModelLimits, "claude-")
			require.Contains(t, strings.Split(token.ModelLimits, ","), Gpt63AstraModelName)
		}
	}
}

func TestEnsureSystemTokensForSpecialUserCreatesExactCodexModels(t *testing.T) {
	setupGrok45EntitlementTestDB(t)
	userID := AdminSystemTokenUserID + 206
	user := model.User{
		Id:       userID,
		Username: "system-token-special-user",
		AffCode:  "system-token-special-user-aff",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
		Group:    "default",
	}
	user.SetSetting(dto.UserSetting{TextPricingGroup: SpecialPricingGroupName})
	require.NoError(t, model.DB.Create(&user).Error)

	result, err := EnsureSystemTokensForUserID(context.Background(), userID)

	require.NoError(t, err)
	require.Equal(t, 5, result.Created)
	var token model.Token
	require.NoError(t, model.DB.Where("user_id = ? AND name = ?", userID, "星人 Codex 文本令牌").First(&token).Error)
	require.Equal(t, SpecialPricingGroupName, token.Group)
	require.Equal(t, strings.Join(SpecialPricingModels(), ","), token.ModelLimits)
	require.False(t, token.CrossGroupRetry)
	var auto model.Token
	require.NoError(t, model.DB.Where("user_id = ? AND name = ?", userID, model.CodexAutoTokenName).First(&auto).Error)
	require.Equal(t, SpecialPricingGroupName, auto.Group)
	require.Equal(t, append(SpecialPricingModels(), model.CodexClaudeModels()...), strings.Split(auto.ModelLimits, ","))
	require.False(t, auto.CrossGroupRetry)

	tag := "xingren-gpt63-astra-special-1"
	channel := model.Channel{Type: constant.ChannelTypeOpenAI, Tag: &tag, Status: common.ChannelStatusEnabled}
	require.NoError(t, model.DB.Create(&channel).Error)
	require.NoError(t, model.DB.Create(&model.Ability{
		Group: SpecialPricingGroupName, Model: Gpt63AstraModelName, ChannelId: channel.Id, Enabled: true,
	}).Error)

	models, err := SpecialCodexTokenModelsWithActiveGemini(token.Name)
	require.NoError(t, err)
	require.Equal(t, append(SpecialPricingModels(), Gpt63AstraModelName), models)

	_, err = EnsureSystemTokensForUserID(context.Background(), userID)
	require.NoError(t, err)
	require.NoError(t, model.DB.First(&token, token.Id).Error)
	require.Equal(t, models, strings.Split(token.ModelLimits, ","))
}

func TestZwacaGeminiSystemTokenLimitsFollowPublishedRoutes(t *testing.T) {
	setupGrok45EntitlementTestDB(t)
	profile := SystemTokenProfile{Mode: "codex", Name: "星人 Codex 文本令牌", Models: []string{"gpt-6.2-sol"}}
	for _, route := range []struct {
		model, tag, group string
		status            int
		enabled           bool
	}{
		{"gemini-4-neon", "xingren-zwaca-gemini-4-neon", "default", 1, true},
		{"gemini-3.8-flash", "xingren-zwaca-gemini-3.8-flash", "discount", 1, true},
		{"gemini-3.7-flash", "xingren-zwaca-gemini-3.7-flash", "special", 1, true},
		{"gemini-4-argon", "xingren-zwaca-gemini-4-argon", "default", 1, false},
		{"gemini-3.6-flash", "xingren-zwaca-gemini-3.6-flash-old", "default", 1, true},
		{"gemini-4-hydrogen", "xingren-zwaca-gemini-4-hydrogen", "default", 2, true},
	} {
		tag := route.tag
		channel := model.Channel{Type: constant.ChannelTypeOpenAI, Tag: &tag, Status: route.status}
		require.NoError(t, model.DB.Create(&channel).Error)
		require.NoError(t, model.DB.Create(&model.Ability{
			Group: route.group, Model: route.model, ChannelId: channel.Id, Enabled: route.enabled,
		}).Error)
	}

	models, err := systemTokenModelsWithActiveGemini(model.DB, profile, "discount,default")
	require.NoError(t, err)
	require.Equal(t, []string{"gpt-6.2-sol", "gemini-3.8-flash", "gemini-4-neon"}, models)

	models, err = SpecialCodexTokenModelsWithActiveGemini(profile.Name)
	require.NoError(t, err)
	require.Equal(t, append(SpecialPricingModels(), "gemini-3.7-flash"), models)
}

func TestEnsureSystemTokensPreservesPublicClaudeGroupAndRepairsModelLimits(t *testing.T) {
	setupGrok45EntitlementTestDB(t)
	userID := AdminSystemTokenUserID + 201
	require.NoError(t, model.DB.Create(&model.User{
		Id:       userID,
		Username: "system-token-claude-group-user",
		AffCode:  "system-token-claude-group-user-aff",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
		Group:    "default",
	}).Error)

	_, err := EnsureSystemTokensForUserID(context.Background(), userID)
	require.NoError(t, err)

	var token model.Token
	require.NoError(t, model.DB.Where("user_id = ? AND name = ?", userID, SystemClaudeTokenName).First(&token).Error)
	require.NoError(t, model.DB.Model(&model.Token{}).Where("id = ?", token.Id).Updates(map[string]interface{}{
		"group":             ClaudeKiroPricingGroupName,
		"model_limits":      "claude-haiku-4-5-20251001",
		"cross_group_retry": true,
	}).Error)

	result, err := EnsureSystemTokensForUserID(context.Background(), userID)

	require.NoError(t, err)
	require.Equal(t, 1, result.Updated)
	require.NoError(t, model.DB.First(&token, token.Id).Error)
	models, ok := PublicClaudeTokenModels(ClaudeKiroPricingGroupName)
	require.True(t, ok)
	require.Equal(t, ClaudeKiroPricingGroupName, token.Group)
	require.Equal(t, strings.Join(models, ","), token.ModelLimits)
	require.False(t, token.CrossGroupRetry)
}

func TestEnsureSystemTokensPreservesPublicClaudeTerminalGroupAndRepairsModelLimits(t *testing.T) {
	setupGrok45EntitlementTestDB(t)
	userID := AdminSystemTokenUserID + 205
	require.NoError(t, model.DB.Create(&model.User{
		Id:       userID,
		Username: "system-token-claude-terminal-user",
		AffCode:  "system-token-claude-terminal-user-aff",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
		Group:    "default",
	}).Error)

	_, err := EnsureSystemTokensForUserID(context.Background(), userID)
	require.NoError(t, err)

	var token model.Token
	require.NoError(t, model.DB.Where("user_id = ? AND name = ?", userID, SystemClaudeTokenName).First(&token).Error)
	require.NoError(t, model.DB.Model(&model.Token{}).Where("id = ?", token.Id).Updates(map[string]interface{}{
		"group":             ClaudeTerminalPricingGroupName,
		"model_limits":      "claude-sonnet-5",
		"cross_group_retry": true,
	}).Error)

	result, err := EnsureSystemTokensForUserID(context.Background(), userID)

	require.NoError(t, err)
	require.Equal(t, 1, result.Updated)
	require.NoError(t, model.DB.First(&token, token.Id).Error)
	models, ok := PublicClaudeTokenModels(ClaudeTerminalPricingGroupName)
	require.True(t, ok)
	require.Equal(t, ClaudeTerminalPricingGroupName, token.Group)
	require.Equal(t, strings.Join(models, ","), token.ModelLimits)
	require.False(t, token.CrossGroupRetry)
}

func TestEnsureSystemTokensPreservesPublicClaudeGroupChainAndMergesModels(t *testing.T) {
	setupGrok45EntitlementTestDB(t)
	userID := AdminSystemTokenUserID + 203
	require.NoError(t, model.DB.Create(&model.User{
		Id:       userID,
		Username: "system-token-claude-chain-user",
		AffCode:  "system-token-claude-chain-user-aff",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
		Group:    "default",
	}).Error)

	_, err := EnsureSystemTokensForUserID(context.Background(), userID)
	require.NoError(t, err)

	var token model.Token
	require.NoError(t, model.DB.Where("user_id = ? AND name = ?", userID, SystemClaudeTokenName).First(&token).Error)
	groupChain := ClaudeKiroPricingGroupName + "," + ClaudeExternalPricingGroupName
	require.NoError(t, model.DB.Model(&model.Token{}).Where("id = ?", token.Id).Updates(map[string]interface{}{
		"group":        groupChain,
		"model_limits": "claude-sonnet-5",
	}).Error)

	result, err := EnsureSystemTokensForUserID(context.Background(), userID)

	require.NoError(t, err)
	require.Equal(t, 1, result.Updated)
	require.NoError(t, model.DB.First(&token, token.Id).Error)
	models, ok := PublicClaudeTokenModelsForGroupChain(groupChain)
	require.True(t, ok)
	require.Equal(t, groupChain, token.Group)
	require.Equal(t, strings.Join(models, ","), token.ModelLimits)
}

func TestEnsureSystemTokensPreservesManagedCodexGroupChain(t *testing.T) {
	setupGrok45EntitlementTestDB(t)
	userID := AdminSystemTokenUserID + 204
	require.NoError(t, model.DB.Create(&model.User{
		Id:       userID,
		Username: "system-token-codex-chain-user",
		AffCode:  "system-token-codex-chain-user-aff",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
		Group:    "default",
	}).Error)

	_, err := EnsureSystemTokensForUserID(context.Background(), userID)
	require.NoError(t, err)
	var token model.Token
	require.NoError(t, model.DB.Where("user_id = ? AND name = ?", userID, "星人 Codex 文本令牌").First(&token).Error)
	require.NoError(t, model.DB.Model(&model.Token{}).Where("id = ?", token.Id).Update("group", "default,discount,plus").Error)

	result, err := EnsureSystemTokensForUserID(context.Background(), userID)

	require.NoError(t, err)
	require.NoError(t, model.DB.First(&token, token.Id).Error)
	require.Equal(t, "default,discount,plus", token.Group)
	require.Zero(t, result.Updated)
}

func TestEnsureSystemTokensRepairsInvalidClaudeGroupToDefault(t *testing.T) {
	setupGrok45EntitlementTestDB(t)
	userID := AdminSystemTokenUserID + 202
	require.NoError(t, model.DB.Create(&model.User{
		Id:       userID,
		Username: "system-token-invalid-claude-group-user",
		AffCode:  "system-token-invalid-claude-group-user-aff",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
		Group:    "default",
	}).Error)

	_, err := EnsureSystemTokensForUserID(context.Background(), userID)
	require.NoError(t, err)

	var token model.Token
	require.NoError(t, model.DB.Where("user_id = ? AND name = ?", userID, SystemClaudeTokenName).First(&token).Error)
	require.NoError(t, model.DB.Model(&model.Token{}).Where("id = ?", token.Id).Update("group", "internal").Error)

	result, err := EnsureSystemTokensForUserID(context.Background(), userID)

	require.NoError(t, err)
	require.Equal(t, 1, result.Updated)
	require.NoError(t, model.DB.First(&token, token.Id).Error)
	require.Equal(t, ClaudeExternalPricingGroupName, token.Group)
}

func TestReconcileUserSystemTokensForEnabledUsersBackfillsAndIsIdempotent(t *testing.T) {
	setupGrok45EntitlementTestDB(t)
	require.NoError(t, model.DB.Create(&[]model.User{
		{
			Id:       301,
			Username: "enabled-system-token-user",
			AffCode:  "enabled-system-token-user-aff",
			Role:     common.RoleCommonUser,
			Status:   common.UserStatusEnabled,
			Group:    "default",
		},
		{
			Id:       302,
			Username: "disabled-system-token-user",
			AffCode:  "disabled-system-token-user-aff",
			Role:     common.RoleCommonUser,
			Status:   common.UserStatusDisabled,
			Group:    "default",
		},
	}).Error)

	result, err := ReconcileUserSystemTokensForEnabledUsers(context.Background())

	require.NoError(t, err)
	require.Equal(t, 1, result.UsersScanned)
	require.Equal(t, 5, result.Created)
	require.Zero(t, result.Updated)
	require.Zero(t, result.Failed)
	var enabledTokenCount int64
	require.NoError(t, model.DB.Model(&model.Token{}).Where("user_id = ?", 301).Count(&enabledTokenCount).Error)
	require.EqualValues(t, 5, enabledTokenCount)
	var disabledTokenCount int64
	require.NoError(t, model.DB.Model(&model.Token{}).Where("user_id = ?", 302).Count(&disabledTokenCount).Error)
	require.Zero(t, disabledTokenCount)

	secondResult, err := ReconcileUserSystemTokensForEnabledUsers(context.Background())
	require.NoError(t, err)
	require.Equal(t, 1, secondResult.UsersScanned)
	require.Zero(t, secondResult.Created)
	require.Zero(t, secondResult.Updated)
	require.Equal(t, 5, secondResult.Skipped)
	require.Zero(t, secondResult.Failed)
}

func TestSystemTokenProfilesIncludesIsolatedGrok45Token(t *testing.T) {
	var grokProfile *SystemTokenProfile
	for _, profile := range SystemTokenProfiles() {
		if profile.Mode == "grok" {
			profileCopy := profile
			grokProfile = &profileCopy
			break
		}
	}

	require.NotNil(t, grokProfile)
	require.Equal(t, "星人 Grok 4.5 测试令牌", grokProfile.Name)
	require.Equal(t, GrokManagedModelNames(), grokProfile.Models)
	require.Equal(t, Grok45PricingGroupName, grokProfile.Group)
}

func TestGrok45SystemTokenLimitsAreReconciledExactly(t *testing.T) {
	profile := SystemTokenProfile{
		Mode:   "grok",
		Models: GrokManagedModelNames(),
		Group:  Grok45PricingGroupName,
	}

	require.Equal(t, GrokManagedModelLimits, systemTokenModelLimits("gpt-5.5,"+Grok45ModelName, profile, Grok45PricingGroupName, profile.Models))
}

func TestSpecialCodexSystemTokenLimitsAreReconciledExactly(t *testing.T) {
	profile := SystemTokenProfile{Mode: "codex", Models: []string{"gpt-5.5", "gpt-5.4"}}
	models := systemTokenModelsForGroup(profile, SpecialPricingGroupName)

	require.Equal(t, SpecialPricingModels(), models)
	require.Equal(t, strings.Join(SpecialPricingModels(), ","), systemTokenModelLimits("gpt-5.4", profile, SpecialPricingGroupName, models))
	require.Equal(t, "gpt-5.4,"+strings.Join(models, ","), systemTokenModelLimits("gpt-5.4", profile, "default", models))
}

func TestSystemTokenProfilesReconcilePreservesExternallyManagedModelLimitsExceptClaude(t *testing.T) {
	setupGrok45EntitlementTestDB(t)
	require.NoError(t, model.DB.Create(&model.User{
		Id:       AdminSystemTokenUserID,
		Username: "system-token-admin",
		AffCode:  "system-token-admin-aff",
		Role:     common.RoleRootUser,
		Status:   common.UserStatusEnabled,
		Group:    "internal",
	}).Error)

	for _, profile := range SystemTokenProfiles() {
		group := "internal"
		limits := "externally-managed-" + profile.Mode
		if profile.Mode == "grok" {
			group = Grok45PricingGroupName
			limits = GrokManagedModelLimits
		} else if profile.Mode == "claude" {
			group = ClaudeExternalPricingGroupName
		}
		require.NoError(t, model.DB.Create(&model.Token{
			UserId:             AdminSystemTokenUserID,
			Key:                "system-token-" + profile.Mode,
			Status:             common.TokenStatusEnabled,
			Name:               profile.Name,
			ExpiredTime:        -1,
			UnlimitedQuota:     true,
			ModelLimitsEnabled: true,
			ModelLimits:        limits,
			Group:              group,
			CrossGroupRetry:    !profile.isCodex() && profile.Mode != "grok" && profile.Mode != "claude",
		}).Error)
	}

	result, err := EnsureSystemTokensForUserID(context.Background(), AdminSystemTokenUserID)
	require.NoError(t, err)
	require.Zero(t, result.Created)
	require.Equal(t, 1, result.Updated)
	require.Equal(t, len(SystemTokenProfiles())-1, result.Skipped)

	for _, profile := range SystemTokenProfiles() {
		if profile.Mode == "grok" {
			continue
		}
		var token model.Token
		require.NoError(t, model.DB.Where("user_id = ? AND name = ?", AdminSystemTokenUserID, profile.Name).First(&token).Error)
		if profile.Mode == "claude" {
			require.Equal(t, strings.Join(profile.Models, ","), token.ModelLimits)
			continue
		}
		require.Equal(t, "externally-managed-"+profile.Mode, token.ModelLimits)
	}
}
