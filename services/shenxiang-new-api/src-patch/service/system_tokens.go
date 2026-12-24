package service

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type SystemTokenProfile struct {
	Mode   string
	Name   string
	Models []string
	Group  string
}

type SystemTokenEnsureResult struct {
	UserID  int
	Created int
	Updated int
	Skipped int
}

const AdminSystemTokenUserID = 1

const (
	SystemClaudeTokenName     = "星人 Claude 高阶令牌"
	claudeUserTokenName       = "claude"
	rawGPTImage2ModelName     = "gpt-image-2"
	productGPTImage2ModelName = "gpt-image-2-4K"
	codexImage15KModelName    = "image 2电商商品图快速通道(1.5K)"
	banana3ChannelTag         = "xingren-banana3-image"
	banana3PublicGroups       = "default,standard,pro,code,internal"
)

func IsPublicClaudeTokenName(name string) bool {
	name = strings.TrimSpace(name)
	return strings.EqualFold(name, claudeUserTokenName) || name == SystemClaudeTokenName
}

func PublicClaudeTokenModels(group string) ([]string, bool) {
	switch strings.TrimSpace(group) {
	case ClaudeKiroPricingGroupName:
		return []string{
			"claude-fable-5",
			"claude-opus-4-6",
			"claude-opus-4-7",
			"claude-opus-4-8",
			"claude-sonnet-4-5-20250929",
			"claude-sonnet-4-6",
			"claude-sonnet-5",
		}, true
	case ClaudeKiroStablePricingGroupName:
		return []string{
			"claude-fable-5",
			"claude-fable-5-1",
			"claude-fable-5-2",
			"claude-haiku-4-5-20251001",
			"claude-opus-4-5-20251101",
			"claude-opus-4-6",
			"claude-opus-4-7",
			"claude-opus-4-8",
			"claude-opus-5",
			"claude-opus-5-5",
			"claude-opus-5-6",
			"claude-sonnet-4-5-20250929",
			"claude-sonnet-4-6",
			"claude-sonnet-5",
			"claude-sonnet-5-5",
		}, true
	case ClaudeTerminalPricingGroupName, ClaudeExternalPricingGroupName, ClaudeWelfarePricingGroupName, ClaudeWelfare001PricingGroupName:
		return []string{
			"claude-fable-5",
			"claude-haiku-4-5-20251001",
			"claude-opus-4-6",
			"claude-opus-4-7",
			"claude-opus-4-8",
			"claude-sonnet-4-6",
			"claude-sonnet-5",
		}, true
	default:
		return nil, false
	}
}

func PublicClaudeTokenModelsForGroupChain(groupChain string) ([]string, bool) {
	_, groups, err := NormalizeTokenGroupChain(groupChain)
	if err != nil || len(groups) == 0 {
		return nil, false
	}
	models := make([]string, 0)
	seen := make(map[string]struct{})
	for _, group := range groups {
		groupModels, ok := PublicClaudeTokenModels(group)
		if !ok {
			return nil, false
		}
		for _, modelName := range groupModels {
			if _, exists := seen[modelName]; exists {
				continue
			}
			seen[modelName] = struct{}{}
			models = append(models, modelName)
		}
	}
	return models, true
}

func videoTokenModels() []string {
	return []string{
		"moon-video-2.5-480p",
		"moon-video-2.5-720p",
		"grok-video-super-720p",
		"seedance-2.0-ld-17",
		"seedance-sd2-fast-720p",
		"grok-video-1.5",
		"grok-video-1.5-1080p",
		"grok4.6视频",
	}
}

func (profile SystemTokenProfile) isCodex() bool {
	return profile.Mode == "codex" || profile.Mode == "codex-auto"
}

func SystemTokenProfiles() []SystemTokenProfile {
	codexModels := []string{"gpt-5.4", "gpt-5.4-mini", "gpt-5.6-terra", "gpt-5.6-sol", "gpt-6-astra", "gpt-6-sol", "gpt-6.1-sol", "gpt-6.2-sol", "gpt-6.2-astra", Gpt63AstraModelName, "gpt-5.5-openai-compact", "codex-auto-review", codexImage15KModelName}
	return []SystemTokenProfile{
		{
			Mode:   "codex",
			Name:   "星人 Codex 文本令牌",
			Models: codexModels,
		},
		{
			Mode:   "codex-auto",
			Name:   model.CodexAutoTokenName,
			Models: append(codexModels, model.CodexClaudeModels()...),
		},
		{
			Mode:   "claude",
			Name:   SystemClaudeTokenName,
			Models: mustPublicClaudeTokenModels(ClaudeExternalPricingGroupName),
			Group:  ClaudeExternalPricingGroupName,
		},
		{
			Mode:   "image",
			Name:   "星人图像生成令牌",
			Models: []string{"gpt-image-2-4K", PublicDiscountImage2ModelName, PublicStableImage2ModelName, "grok-imagine-image", "grok 4.6图片", "banana-2", "gemini-3-pro-image-preview", "gemini-3.1-flash-image", "gemini-3-pro-image", "gpt-image-2.5-flare", "gpt-image-2.5-sunburst", "ecommerce-banana-2", codexImage15KModelName, UpscalePrecisionModel, UpscaleCreativeModel},
		},
		{
			Mode:   "video",
			Name:   "星人视频生成令牌",
			Models: videoTokenModels(),
		},
		{
			Mode:   "grok",
			Name:   Grok45AdminTokenName,
			Models: GrokManagedModelNames(),
			Group:  Grok45PricingGroupName,
		},
	}
}

func IsAdminSystemTokenUserID(userID int) bool {
	return userID == AdminSystemTokenUserID
}

func systemTokenProfilesForUserID(userID int) []SystemTokenProfile {
	profiles := SystemTokenProfiles()
	if IsAdminSystemTokenUserID(userID) {
		return profiles
	}
	publicProfiles := make([]SystemTokenProfile, 0, len(profiles))
	for _, profile := range profiles {
		if profile.Mode != "grok" {
			publicProfiles = append(publicProfiles, profile)
		}
	}
	return publicProfiles
}

func EnsureSystemTokensForUserID(ctx context.Context, userID int) (SystemTokenEnsureResult, error) {
	result := SystemTokenEnsureResult{UserID: userID}
	if userID <= 0 {
		return result, fmt.Errorf("invalid user id: %d", userID)
	}

	err := model.DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var user model.User
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ? AND status = ?", userID, common.UserStatusEnabled).First(&user).Error; err != nil {
			return err
		}

		userSetting := user.GetSetting()
		preferredTextGroup, hasPreferredTextGroup := model.NormalizeTextPricingGroup(userSetting.TextPricingGroup)
		// The text profile is reconciled first. New auto keys inherit its GPT
		// group chain, including existing customers' fallback preferences.
		textTokenGroup := ""
		for _, profile := range systemTokenProfilesForUserID(userID) {
			tokenGroup := strings.TrimSpace(profile.Group)
			if tokenGroup == "" {
				tokenGroup = user.Group
			}
			if profile.isCodex() && hasPreferredTextGroup {
				tokenGroup = preferredTextGroup
			}
			if profile.Mode == "codex-auto" && textTokenGroup != "" {
				tokenGroup = textTokenGroup
			}
			var token model.Token
			if err := tx.Where("user_id = ? AND name = ?", user.Id, profile.Name).First(&token).Error; err != nil {
				if !errors.Is(err, gorm.ErrRecordNotFound) {
					return err
				}
			} else {
				if profile.isCodex() {
					if legacyGroupChain, _, ok := model.NormalizeTextPricingGroupChain(token.Group); ok &&
						(strings.Contains(legacyGroupChain, ",") || !hasPreferredTextGroup) {
						tokenGroup = legacyGroupChain
					}
				}
				if profile.Mode == "claude" {
					if claudeGroup, _, chainErr := NormalizeTokenGroupChain(token.Group); chainErr == nil && IsPublicClaudeTokenGroupChain(claudeGroup) {
						tokenGroup = claudeGroup
					}
				}
				if profile.Mode == "codex" {
					textTokenGroup = tokenGroup
				}
				updates := map[string]interface{}{}
				if !token.ModelLimitsEnabled || profile.Mode == "grok" || profile.Mode == "claude" ||
					(profile.Mode == "codex" && tokenGroup == SpecialPricingGroupName) {
					profileModels, err := systemTokenModelsWithActiveGemini(tx, profile, tokenGroup)
					if err != nil {
						return err
					}
					if !token.ModelLimitsEnabled {
						updates["model_limits_enabled"] = true
						updates["model_limits"] = strings.Join(profileModels, ",")
					} else if nextLimits := systemTokenModelLimits(token.ModelLimits, profile, tokenGroup, profileModels); nextLimits != token.ModelLimits {
						updates["model_limits"] = nextLimits
					}
				} else if profile.Mode == "image" {
					banana3Available, err := hasPublishedBanana3Route(tx, tokenGroup)
					if err != nil {
						return err
					}
					if banana3Available {
						nextLimits := mergeModelLimits(token.ModelLimits, []string{dto.NanoBanana3Model})
						if nextLimits != token.ModelLimits {
							updates["model_limits"] = nextLimits
						}
					}
				}
				if token.Group != tokenGroup {
					updates["group"] = tokenGroup
				}
				if (profile.Mode == "grok" || profile.isCodex() || profile.Mode == "claude") && token.CrossGroupRetry {
					updates["cross_group_retry"] = false
				}
				if len(updates) > 0 {
					if err := tx.Model(&model.Token{}).Where("id = ?", token.Id).Updates(updates).Error; err != nil {
						return err
					}
					result.Updated++
				} else {
					result.Skipped++
				}
				continue
			}

			if profile.Mode == "codex" {
				textTokenGroup = tokenGroup
			}
			var count int64
			if err := tx.Model(&model.Token{}).Where("user_id = ? AND name = ?", user.Id, profile.Name).Count(&count).Error; err != nil {
				return err
			}
			if count > 0 {
				result.Skipped++
				continue
			}

			key, err := common.GenerateKey()
			if err != nil {
				return err
			}
			profileModels, err := systemTokenModelsWithActiveGemini(tx, profile, tokenGroup)
			if err != nil {
				return err
			}
			newToken := model.Token{
				UserId:             user.Id,
				Key:                key,
				Status:             common.TokenStatusEnabled,
				Name:               profile.Name,
				CreatedTime:        common.GetTimestamp(),
				AccessedTime:       common.GetTimestamp(),
				ExpiredTime:        -1,
				RemainQuota:        0,
				UnlimitedQuota:     true,
				ModelLimitsEnabled: true,
				ModelLimits:        strings.Join(profileModels, ","),
				Group:              tokenGroup,
				CrossGroupRetry:    profile.Mode != "grok" && !profile.isCodex() && profile.Mode != "claude",
			}
			if err := tx.Create(&newToken).Error; err != nil {
				return err
			}
			result.Created++
		}
		return nil
	})
	if err != nil {
		return result, err
	}
	if result.Created > 0 || result.Updated > 0 {
		if err := model.InvalidateUserTokensCache(userID); err != nil {
			return result, fmt.Errorf("failed to invalidate system token cache for user %d: %w", userID, err)
		}
	}
	return result, nil
}

type UserSystemTokenReconcileResult struct {
	UsersScanned int
	Created      int
	Updated      int
	Skipped      int
	Failed       int
}

func ReconcileUserSystemTokensForEnabledUsers(ctx context.Context) (UserSystemTokenReconcileResult, error) {
	result := UserSystemTokenReconcileResult{}
	var userIDs []int
	if err := model.DB.WithContext(ctx).Model(&model.User{}).
		Where("status = ? AND id <> ?", common.UserStatusEnabled, AdminSystemTokenUserID).
		Order("id").Pluck("id", &userIDs).Error; err != nil {
		return result, err
	}

	var lastErr error
	for _, userID := range userIDs {
		if err := ctx.Err(); err != nil {
			return result, err
		}
		result.UsersScanned++
		userResult, err := EnsureSystemTokensForUserID(ctx, userID)
		if err != nil {
			result.Failed++
			lastErr = err
			continue
		}
		result.Created += userResult.Created
		result.Updated += userResult.Updated
		result.Skipped += userResult.Skipped
	}
	if result.Failed > 0 {
		return result, fmt.Errorf("failed to reconcile system tokens for %d enabled users: %w", result.Failed, lastErr)
	}
	return result, nil
}

func mustPublicClaudeTokenModels(group string) []string {
	models, ok := PublicClaudeTokenModelsForGroupChain(group)
	if !ok {
		panic("invalid public Claude token group: " + group)
	}
	return models
}

func systemTokenModelsForGroup(profile SystemTokenProfile, group string) []string {
	if profile.isCodex() && strings.TrimSpace(group) == SpecialPricingGroupName {
		return SpecialCodexTokenModels(profile.Name)
	}
	if profile.Mode == "claude" {
		return mustPublicClaudeTokenModels(group)
	}
	return profile.Models
}

func systemTokenModelsWithActiveGemini(tx *gorm.DB, profile SystemTokenProfile, group string) ([]string, error) {
	models := systemTokenModelsForGroup(profile, group)
	if profile.Mode == "image" {
		available, err := hasPublishedBanana3Route(tx, group)
		if err != nil {
			return nil, err
		}
		if available {
			models = append(append([]string(nil), models...), dto.NanoBanana3Model)
		}
		return models, nil
	}
	if !profile.isCodex() {
		return models, nil
	}
	if strings.TrimSpace(group) == SpecialPricingGroupName {
		return specialCodexTokenModelsWithActiveRoutes(tx, profile.Name)
	}
	return AppendActiveZwacaGeminiModels(tx, models, group)
}

func hasPublishedBanana3Route(tx *gorm.DB, group string) (bool, error) {
	groups := tokenGroupValues(group)
	if strings.TrimSpace(group) == "auto" {
		groups = tokenGroupValues(banana3PublicGroups)
	}
	var count int64
	err := tx.Model(&model.Ability{}).
		Joins("JOIN channels ON channels.id = abilities.channel_id").
		Where("abilities.model = ? AND abilities.enabled = ?", dto.NanoBanana3Model, true).
		Where(clause.IN{Column: clause.Column{Table: "abilities", Name: "group"}, Values: groups}).
		Where("channels.status = ? AND channels.type = ? AND channels.tag = ?", common.ChannelStatusEnabled, constant.ChannelTypeGemini, banana3ChannelTag).
		Where("channels.models = ? AND channels.base_url = ? AND channels.model_mapping = ?", dto.NanoBanana3Model, "https://api.tu-zi.com", "{}").
		Where(clause.Eq{Column: clause.Column{Table: "channels", Name: "group"}, Value: banana3PublicGroups}).
		Count(&count).Error
	return count > 0, err
}

func SpecialCodexTokenModelsWithActiveGemini(tokenName string) ([]string, error) {
	return specialCodexTokenModelsWithActiveRoutes(model.DB, tokenName)
}

func specialCodexTokenModelsWithActiveRoutes(tx *gorm.DB, tokenName string) ([]string, error) {
	models := SpecialCodexTokenModels(tokenName)
	if tx == nil {
		return models, nil
	}
	var count int64
	err := tx.Model(&model.Ability{}).
		Joins("JOIN channels ON channels.id = abilities.channel_id").
		Where(clause.Eq{Column: clause.Column{Table: "abilities", Name: "group"}, Value: SpecialPricingGroupName}).
		Where("abilities.model = ? AND abilities.enabled = ?", Gpt63AstraModelName, true).
		Where("channels.status = ? AND channels.type = ? AND channels.tag LIKE ?",
			common.ChannelStatusEnabled, constant.ChannelTypeOpenAI, "xingren-gpt63-astra-special-%").
		Count(&count).Error
	if err != nil {
		return nil, err
	}
	if count > 0 {
		models = append(models, Gpt63AstraModelName)
	}
	return AppendActiveZwacaGeminiModels(tx, models, SpecialPricingGroupName)
}

func AppendActiveZwacaGeminiModels(tx *gorm.DB, models []string, group string) ([]string, error) {
	if tx == nil {
		return models, nil
	}
	// Keep bootstrap permissions when the fallback is offline, without granting
	// other Gemini IDs to an unregistered AIHub channel.
	aihub := tx.Session(&gorm.Session{NewDB: true}).
		Where("channels.base_url = ? AND channels.models = abilities.model AND channels.tag = abilities.tag", "https://aihub.top").
		Where("COALESCE(channels.model_mapping, '') IN ?", []string{"", "{}"}).
		Where(clause.Eq{Column: clause.Column{Table: "channels", Name: "group"}, Value: "default,standard,pro,code,internal,discount,plus,special"}).
		Where("abilities.model IN ?", []string{"gemini-4-hydrogen", "gemini-4-neon"})
	var enabled []struct{ Model, Tag string }
	err := tx.Model(&model.Ability{}).
		Select("abilities.model, channels.tag").
		Joins("JOIN channels ON channels.id = abilities.channel_id").
		Where(clause.IN{Column: clause.Column{Table: "abilities", Name: "group"}, Values: tokenGroupValues(group)}).
		Where("abilities.enabled = ? AND channels.status = ? AND channels.type = ?",
			true, common.ChannelStatusEnabled, constant.ChannelTypeOpenAI).
		Where(tx.Session(&gorm.Session{NewDB: true}).Where("channels.tag LIKE ?", "xingren-zwaca-%").Or(aihub)).
		Distinct().Order("abilities.model").Scan(&enabled).Error
	if err != nil {
		return nil, err
	}
	models = append([]string(nil), models...)
	for _, route := range enabled {
		if IsZwacaGeminiModel(route.Model) &&
			(route.Tag == "xingren-zwaca-"+route.Model || route.Tag == "xingren-aihub-"+route.Model) &&
			!slices.Contains(models, route.Model) {
			models = append(models, route.Model)
		}
	}
	return models, nil
}

func tokenGroupValues(group string) []interface{} {
	groups := strings.Split(group, ",")
	values := make([]interface{}, 0, len(groups))
	for _, item := range groups {
		values = append(values, strings.TrimSpace(item))
	}
	return values
}

func systemTokenModelLimits(existing string, profile SystemTokenProfile, group string, models []string) string {
	if profile.Mode == "grok" || profile.Mode == "claude" ||
		(profile.Mode == "codex" && strings.TrimSpace(group) == SpecialPricingGroupName) {
		return strings.Join(models, ",")
	}
	return mergeModelLimits(existing, models)
}

func mergeModelLimits(existing string, required []string) string {
	values := make([]string, 0, len(required))
	seen := make(map[string]bool)
	for _, modelName := range strings.Split(existing, ",") {
		modelName = strings.TrimSpace(modelName)
		modelName = canonicalSystemTokenModelLimit(modelName)
		if modelName == "" || seen[modelName] {
			continue
		}
		seen[modelName] = true
		values = append(values, modelName)
	}
	for _, modelName := range required {
		modelName = strings.TrimSpace(modelName)
		modelName = canonicalSystemTokenModelLimit(modelName)
		if modelName == "" || seen[modelName] {
			continue
		}
		seen[modelName] = true
		values = append(values, modelName)
	}
	return strings.Join(values, ",")
}

func canonicalSystemTokenModelLimit(modelName string) string {
	if strings.EqualFold(strings.TrimSpace(modelName), rawGPTImage2ModelName) {
		return productGPTImage2ModelName
	}
	return strings.TrimSpace(modelName)
}
