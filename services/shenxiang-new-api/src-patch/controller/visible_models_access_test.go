package controller

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestListVisibleModelsNegotiatesCodexCatalog(t *testing.T) {
	withSelfUseModeEnabled(t)
	db := setupModelListControllerTestDB(t)
	models := []string{"gpt-6.1-sol", "gpt-6.3-astra", "claude-opus-5-5", "claude-opus-5-6", "gemini-4-neon", "gemini-4-argon"}
	require.NoError(t, db.Create(&model.Channel{
		Id: 101, Name: "codex-catalog", Type: constant.ChannelTypeOpenAI,
		Status: common.ChannelStatusEnabled, Group: "default", Models: strings.Join(models, ","),
	}).Error)
	for _, name := range models {
		require.NoError(t, db.Create(&model.Ability{Group: "default", Model: name, ChannelId: 101, Enabled: true}).Error)
	}

	getList := func(path string) (map[string]json.RawMessage, http.Header) {
		recorder := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(recorder)
		ctx.Request = httptest.NewRequest(http.MethodGet, path, nil)
		ctx.Set("id", 101)
		common.SetContextKey(ctx, constant.ContextKeyUserGroup, "default")
		common.SetContextKey(ctx, constant.ContextKeyTokenModelLimitEnabled, true)
		common.SetContextKey(ctx, constant.ContextKeyTokenModelLimit, map[string]bool{
			"gpt-6.1-sol": true, "gpt-6.3-astra": true, "claude-opus-5-5": true, "claude-opus-5-6": true, "gemini-4-neon": true,
		})
		ListVisibleModels(ctx, constant.ChannelTypeOpenAI)
		require.Equal(t, http.StatusOK, recorder.Code)
		var response map[string]json.RawMessage
		require.NoError(t, json.Unmarshal(recorder.Body.Bytes(), &response))
		return response, recorder.Header()
	}

	standard, _ := getList("/v1/models")
	require.NotContains(t, standard, "models")
	require.JSONEq(t, `"list"`, string(standard["object"]))
	invalidVersion, _ := getList("/v1/models?client_version=unknown")
	require.Equal(t, standard, invalidVersion)
	geminiCompat, _ := getList("/v1beta/openai/models?client_version=0.174.0")
	require.Equal(t, standard, geminiCompat)
	native, headers := getList("/v1/models?client_version=0.174.0")
	require.Equal(t, standard["data"], native["data"])
	require.Equal(t, "private, no-store", headers.Get("Cache-Control"))

	var catalog []struct {
		Slug            string   `json:"slug"`
		Modalities      []string `json:"input_modalities"`
		ReasoningLevels []struct {
			Effort string `json:"effort"`
		} `json:"supported_reasoning_levels"`
		DefaultReasoningLevel    string `json:"default_reasoning_level"`
		SupportsReasoningSummary bool   `json:"supports_reasoning_summaries"`
	}
	require.NoError(t, json.Unmarshal(native["models"], &catalog))
	require.Len(t, catalog, 5)
	require.Equal(t, "gpt-6.1-sol", catalog[0].Slug)
	require.Equal(t, "claude-opus-5-5", catalog[1].Slug)
	require.Equal(t, []string{"text", "image"}, catalog[1].Modalities)
	require.Equal(t, "claude-opus-5-6", catalog[2].Slug)
	require.Equal(t, []string{"text"}, catalog[2].Modalities)
	require.Equal(t, []struct {
		Effort string `json:"effort"`
	}{{"low"}, {"medium"}, {"high"}, {"xhigh"}, {"max"}}, catalog[2].ReasoningLevels)
	require.Equal(t, "medium", catalog[2].DefaultReasoningLevel)
	require.True(t, catalog[2].SupportsReasoningSummary)
	require.Equal(t, "gemini-4-neon", catalog[3].Slug)
	require.Equal(t, []string{"text"}, catalog[3].Modalities)
	require.Equal(t, "gpt-6.3-astra", catalog[4].Slug)
	require.Equal(t, []string{"text", "image"}, catalog[4].Modalities)
}

func TestCodexCatalogAdvertisesReasoningForGPT63Astra(t *testing.T) {
	model := codexNativeModel("gpt-6.3-astra")
	require.Equal(t, []gin.H{
		{"effort": "low", "description": "low"},
		{"effort": "medium", "description": "medium"},
		{"effort": "high", "description": "high"},
		{"effort": "xhigh", "description": "xhigh"},
		{"effort": "max", "description": "max"},
	}, model["supported_reasoning_levels"])
	require.Equal(t, "medium", model["default_reasoning_level"])
	require.Equal(t, "max", model["multi_agent_reasoning_effort"])
}

func TestCodexCatalogAdvertisesReasoningForPublishedGeminiModels(t *testing.T) {
	for name, defaultEffort := range map[string]string{
		"gemini-4-neon":     "medium",
		"gemini-4-hydrogen": "low",
		"gemini-3.8-flash":  "medium",
		"gemini-3.7-flash":  "medium",
		"gemini-3.6-flash":  "medium",
	} {
		t.Run(name, func(t *testing.T) {
			model := codexNativeModel(name)
			require.Equal(t, []gin.H{
				{"effort": "low", "description": "low"},
				{"effort": "medium", "description": "medium"},
				{"effort": "high", "description": "high"},
			}, model["supported_reasoning_levels"])
			require.Equal(t, defaultEffort, model["default_reasoning_level"])
			require.Equal(t, false, model["supports_reasoning_summaries"])
		})
	}
	argon := codexNativeModel("gemini-4-argon")
	require.Empty(t, argon["supported_reasoning_levels"])
	require.NotContains(t, argon, "default_reasoning_level")
}

func TestCodexCatalogSelectsOnlyVisibleApprovalModels(t *testing.T) {
	for _, tt := range []struct {
		visible  []string
		reviewer string
	}{
		{[]string{"gemini-4-neon", "gpt-5.6-sol", "gpt-6.2-sol", "codex-auto-review"}, "codex-auto-review"},
		{[]string{"gemini-4-neon", "gpt-5.6-sol", "gpt-6.2-sol"}, "gpt-5.6-sol"},
		{[]string{"gemini-4-neon", "gpt-6.2-sol"}, "gpt-6.2-sol"},
		{[]string{"gemini-4-neon"}, ""},
	} {
		catalog := buildCodexNativeModels(tt.visible)
		require.Len(t, catalog, len(tt.visible))
		for _, model := range catalog {
			if tt.reviewer == "" {
				require.NotContains(t, model, "auto_review_model_override")
			} else {
				require.Equal(t, tt.reviewer, model["auto_review_model_override"])
			}
		}
	}
}

func TestListVisibleModelsOnlyReturnsTokenLimitedRoutableModels(t *testing.T) {
	withSelfUseModeEnabled(t)
	db := setupModelListControllerTestDB(t)

	require.NoError(t, db.Create(&[]model.Channel{
		{
			Id:     101,
			Name:   "visible-model-channel",
			Type:   constant.ChannelTypeOpenAI,
			Status: common.ChannelStatusEnabled,
			Group:  "default",
			Models: "visible-model," + service.InternalStableImage2ModelName + "," + service.InternalDiscountImage2ModelName,
		},
		{
			Id:     102,
			Name:   "disabled-model-channel",
			Type:   constant.ChannelTypeOpenAI,
			Status: common.ChannelStatusManuallyDisabled,
			Group:  "default",
			Models: "disabled-model",
		},
	}).Error)
	require.NoError(t, db.Create(&[]model.Ability{
		{Group: "default", Model: "visible-model", ChannelId: 101, Enabled: true},
		{Group: "default", Model: service.InternalStableImage2ModelName, ChannelId: 101, Enabled: true},
		{Group: "default", Model: service.InternalDiscountImage2ModelName, ChannelId: 101, Enabled: true},
		{Group: "default", Model: "disabled-model", ChannelId: 102, Enabled: true},
	}).Error)

	recorder := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(recorder)
	context.Request = httptest.NewRequest(http.MethodGet, "/v1/models", nil)
	context.Set("id", 101)
	common.SetContextKey(context, constant.ContextKeyUserGroup, "default")
	common.SetContextKey(context, constant.ContextKeyTokenModelLimitEnabled, true)
	common.SetContextKey(context, constant.ContextKeyTokenModelLimit, map[string]bool{
		"visible-model":                       true,
		"token-only-model":                    true,
		"disabled-model":                      true,
		service.PublicStableImage2ModelName:   true,
		service.PublicDiscountImage2ModelName: true,
	})

	ListVisibleModels(context, constant.ChannelTypeOpenAI)

	models := decodeListModelsResponse(t, recorder)
	_, publicAliasVisible := models[service.PublicStableImage2ModelName]
	_, discountAliasVisible := models[service.PublicDiscountImage2ModelName]
	require.Contains(t, models, "visible-model")
	require.True(t, publicAliasVisible)
	require.True(t, discountAliasVisible)
	require.NotContains(t, models, "token-only-model")
	require.NotContains(t, models, "disabled-model")
	require.NotContains(t, models, service.InternalDiscountImage2ModelName)
}

func TestListVisibleModelsUsesExplicitTokenGroupChain(t *testing.T) {
	withSelfUseModeEnabled(t)
	db := setupModelListControllerTestDB(t)

	require.NoError(t, db.Create(&[]model.Channel{
		{
			Id:     151,
			Name:   "plus-fallback-channel",
			Type:   constant.ChannelTypeOpenAI,
			Status: common.ChannelStatusEnabled,
			Group:  service.PlusPricingGroupName,
			Models: "plus-fallback-model,plus-token-blocked-model",
		},
		{
			Id:     152,
			Name:   "default-fallback-channel",
			Type:   constant.ChannelTypeOpenAI,
			Status: common.ChannelStatusEnabled,
			Group:  "default",
			Models: "default-fallback-model",
		},
	}).Error)
	require.NoError(t, db.Create(&[]model.Ability{
		{Group: service.PlusPricingGroupName, Model: "plus-fallback-model", ChannelId: 151, Enabled: true},
		{Group: service.PlusPricingGroupName, Model: "plus-token-blocked-model", ChannelId: 151, Enabled: true},
		{Group: "default", Model: "default-fallback-model", ChannelId: 152, Enabled: true},
	}).Error)

	recorder := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(recorder)
	context.Request = httptest.NewRequest(http.MethodGet, "/v1/models", nil)
	context.Set("id", 151)
	common.SetContextKey(context, constant.ContextKeyUserGroup, "default")
	service.SetTokenGroupChain(context, []string{
		service.DiscountPricingGroupName,
		service.PlusPricingGroupName,
		"default",
	})
	common.SetContextKey(context, constant.ContextKeyTokenModelLimitEnabled, true)
	common.SetContextKey(context, constant.ContextKeyTokenModelLimit, map[string]bool{
		"plus-fallback-model":    true,
		"default-fallback-model": true,
	})

	ListVisibleModels(context, constant.ChannelTypeOpenAI)

	models := decodeListModelsResponse(t, recorder)
	require.Contains(t, models, "plus-fallback-model")
	require.Contains(t, models, "default-fallback-model")
	require.NotContains(t, models, "plus-token-blocked-model")
}

func TestRetrieveVisibleModelUsesSameTokenAndGroupVisibility(t *testing.T) {
	withSelfUseModeEnabled(t)
	db := setupModelListControllerTestDB(t)

	require.NoError(t, db.Create(&model.Channel{
		Id:     201,
		Name:   "public-alias-channel",
		Type:   constant.ChannelTypeOpenAI,
		Status: common.ChannelStatusEnabled,
		Group:  "default",
		Models: service.InternalStableImage2ModelName + "," + service.InternalDiscountImage2ModelName,
	}).Error)
	require.NoError(t, db.Create(&[]model.Ability{
		{Group: "default", Model: service.InternalStableImage2ModelName, ChannelId: 201, Enabled: true},
		{Group: "default", Model: service.InternalDiscountImage2ModelName, ChannelId: 201, Enabled: true},
	}).Error)

	t.Run("returns a visible public alias", func(t *testing.T) {
		recorder := httptest.NewRecorder()
		context, _ := gin.CreateTestContext(recorder)
		context.Request = httptest.NewRequest(http.MethodGet, "/v1/models/public", nil)
		context.Params = gin.Params{{Key: "model", Value: service.PublicStableImage2ModelName}}
		context.Set("id", 201)
		common.SetContextKey(context, constant.ContextKeyUserGroup, "default")
		common.SetContextKey(context, constant.ContextKeyTokenModelLimitEnabled, true)
		common.SetContextKey(context, constant.ContextKeyTokenModelLimit, map[string]bool{
			service.PublicStableImage2ModelName: true,
		})

		RetrieveVisibleModel(context, constant.ChannelTypeOpenAI)

		var response dto.OpenAIModels
		require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
		require.Equal(t, service.PublicStableImage2ModelName, response.Id)
		require.NotContains(t, recorder.Body.String(), service.InternalStableImage2ModelName)
	})

	t.Run("returns the published discount public alias", func(t *testing.T) {
		recorder := httptest.NewRecorder()
		context, _ := gin.CreateTestContext(recorder)
		context.Request = httptest.NewRequest(http.MethodGet, "/v1/models/retired", nil)
		context.Params = gin.Params{{Key: "model", Value: service.PublicDiscountImage2ModelName}}
		context.Set("id", 201)
		common.SetContextKey(context, constant.ContextKeyUserGroup, "default")
		common.SetContextKey(context, constant.ContextKeyTokenModelLimitEnabled, true)
		common.SetContextKey(context, constant.ContextKeyTokenModelLimit, map[string]bool{
			service.PublicDiscountImage2ModelName: true,
		})

		RetrieveVisibleModel(context, constant.ChannelTypeOpenAI)

		var response dto.OpenAIModels
		require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
		require.Equal(t, service.PublicDiscountImage2ModelName, response.Id)
		require.NotContains(t, recorder.Body.String(), service.InternalDiscountImage2ModelName)
	})

	t.Run("hides a token model without a current route", func(t *testing.T) {
		recorder := httptest.NewRecorder()
		context, _ := gin.CreateTestContext(recorder)
		context.Request = httptest.NewRequest(http.MethodGet, "/v1/models/gpt-5.4", nil)
		context.Params = gin.Params{{Key: "model", Value: "gpt-5.4"}}
		context.Set("id", 201)
		common.SetContextKey(context, constant.ContextKeyUserGroup, "default")
		common.SetContextKey(context, constant.ContextKeyTokenModelLimitEnabled, true)
		common.SetContextKey(context, constant.ContextKeyTokenModelLimit, map[string]bool{
			"gpt-5.4": true,
		})

		RetrieveVisibleModel(context, constant.ChannelTypeOpenAI)

		var response struct {
			Error types.OpenAIError `json:"error"`
		}
		require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
		require.Equal(t, "model_not_found", response.Error.Code)
		require.NotContains(t, recorder.Body.String(), service.InternalDiscountImage2ModelName)
	})

	t.Run("does not echo an unavailable internal identifier", func(t *testing.T) {
		recorder := httptest.NewRecorder()
		context, _ := gin.CreateTestContext(recorder)
		context.Request = httptest.NewRequest(http.MethodGet, "/v1/models/internal", nil)
		context.Params = gin.Params{{Key: "model", Value: service.InternalDiscountImage2ModelName}}
		context.Set("id", 201)
		common.SetContextKey(context, constant.ContextKeyUserGroup, "default")
		common.SetContextKey(context, constant.ContextKeyTokenModelLimitEnabled, true)
		common.SetContextKey(context, constant.ContextKeyTokenModelLimit, map[string]bool{
			service.PublicDiscountImage2ModelName: true,
		})

		RetrieveVisibleModel(context, constant.ChannelTypeOpenAI)

		var response struct {
			Error types.OpenAIError `json:"error"`
		}
		require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
		require.Equal(t, "model_not_found", response.Error.Code)
		require.NotContains(t, recorder.Body.String(), service.InternalDiscountImage2ModelName)
	})
}

func TestCodexAutoSonnetDiscoveryRequiresPermissionAndVerifiedRoute(t *testing.T) {
	withSelfUseModeEnabled(t)
	db := setupModelListControllerTestDB(t)
	groups, ratios := setting.UserUsableGroups2JSONString(), ratio_setting.GroupRatio2JSONString()
	t.Cleanup(func() {
		require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(groups))
		require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(ratios))
	})
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"GPT","kiro-stable":"Claude"}`))
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1,"kiro-stable":0.22}`))
	route, ok := model.CodexClaudeRouteForModel("claude-sonnet-5-5")
	require.True(t, ok)
	tag := route.ChannelTag
	group, sonnet := service.ClaudeKiroStablePricingGroupName, model.CodexAutoSonnetModelName
	require.NoError(t, db.Create(&model.Channel{Id: 301, Type: constant.ChannelTypeOpenAI, Name: "verified", Status: common.ChannelStatusEnabled, Tag: &tag, Group: group, Models: sonnet}).Error)
	require.NoError(t, db.Create(&model.Ability{Group: group, Model: sonnet, ChannelId: 301, Tag: &tag, Enabled: true}).Error)
	visible := func(tokenName string, grant bool) []string {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodGet, "/v1/models", nil)
		c.Set("token_name", tokenName)
		common.SetContextKey(c, constant.ContextKeyUserGroup, "default")
		service.SetTokenGroupChain(c, []string{"default"})
		common.SetContextKey(c, constant.ContextKeyTokenModelLimitEnabled, true)
		common.SetContextKey(c, constant.ContextKeyTokenModelLimit, map[string]bool{sonnet: grant})
		names, err := visibleModelsForToken(c)
		require.NoError(t, err)
		return names.modelNames
	}
	require.Contains(t, visible(model.CodexAutoTokenName, true), sonnet)
	require.NotContains(t, visible(model.CodexAutoTokenName, false), sonnet)
	require.Contains(t, visible(service.MonthlyCardTokenName, true), sonnet)
	require.NotContains(t, visible(service.MonthlyCardTokenName, false), sonnet)
	require.NotContains(t, visible("星人 Codex 文本令牌", true), sonnet)
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"GPT"}`))
	require.NotContains(t, visible(model.CodexAutoTokenName, true), sonnet)
	require.NotContains(t, visible(service.MonthlyCardTokenName, true), sonnet)
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"GPT","kiro-stable":"Claude"}`))
	require.NoError(t, db.Model(&model.Channel{}).Where("id = ?", 301).Update("tag", "unverified").Error)
	require.NoError(t, db.Model(&model.Ability{}).Where("channel_id = ?", 301).Update("tag", "unverified").Error)
	require.NotContains(t, visible(model.CodexAutoTokenName, true), sonnet)
	require.NotContains(t, visible(service.MonthlyCardTokenName, true), sonnet)
}
