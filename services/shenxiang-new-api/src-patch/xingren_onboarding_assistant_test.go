package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-contrib/sessions"
	"github.com/gin-contrib/sessions/cookie"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
)

func TestXingrenCodexTokenModelLimitsAddsPublic15KImageModel(t *testing.T) {
	got := xingrenCodexTokenModelLimits("gpt-5.4-mini")
	want := "gpt-5.4-mini,image 2电商商品图快速通道(1.5K)"
	if got != want {
		t.Fatalf("xingrenCodexTokenModelLimits() = %q, want %q", got, want)
	}
}

func TestXingrenCodexTokenModelLimitsFallsBackForInvalidTextModel(t *testing.T) {
	got := xingrenCodexTokenModelLimits("image 2电商商品图快速通道(1.5K)")
	want := "gpt-6.1-sol,image 2电商商品图快速通道(1.5K)"
	if got != want {
		t.Fatalf("xingrenCodexTokenModelLimits() = %q, want %q", got, want)
	}
}

func TestXingrenCodexModelRejectsUnknownAsciiModel(t *testing.T) {
	got := xingrenCodexModel("geek2api-image-2")
	if got != xingrenCodexDefaultModel {
		t.Fatalf("xingrenCodexModel() = %q, want %q", got, xingrenCodexDefaultModel)
	}
}

func TestXingrenCodexModelAcceptsAstra(t *testing.T) {
	if got := xingrenCodexModel("gpt-6-astra"); got != "gpt-6-astra" {
		t.Fatalf("xingrenCodexModel() = %q, want gpt-6-astra", got)
	}
	if got := xingrenCodexModel("gpt-6-sol"); got != "gpt-6-sol" {
		t.Fatalf("xingrenCodexModel() = %q, want gpt-6-sol", got)
	}
	if got := xingrenCodexModel("gpt-6.3-astra"); got != "gpt-6.3-astra" {
		t.Fatalf("xingrenCodexModel() = %q, want gpt-6.3-astra", got)
	}
}

func TestXingrenOnboardingExplains413WithoutRetryingSamePayload(t *testing.T) {
	reply := xingrenAssistantKnowledgeReply("unexpected status 413 Payload Too Large cloudflare", nil, nil)
	for _, expected := range []string{"请求体过大", "整段会话", "不要连续重试", "源站没有收到"} {
		if !strings.Contains(reply, expected) {
			t.Fatalf("413 reply missing %q: %s", expected, reply)
		}
	}
}

func TestXingrenCodexTokenGroupDefaultsLegacyUserGroup(t *testing.T) {
	token := buildXingrenCodexUserToken(42, "test-key", "test-token", "gpt-6.1-sol", "internal")
	if token.Group != "default" {
		t.Fatalf("token group = %q, want default", token.Group)
	}
	if token.CrossGroupRetry {
		t.Fatal("new Codex user token must not enable cross-group retry")
	}
}

func TestBuildXingrenCodexTokenResponseIncludesOwnerMetadata(t *testing.T) {
	token := &model.Token{Id: 9001, UserId: 201, Key: "test-key-abcdefghijklmnopqrstuvwxyz", Name: "月卡专用 Key"}

	response, err := buildXingrenCodexTokenResponse(201, token, "monthly_card", "subscription_only", "gpt-5.4-mini", "https://api.aiphui.top/v1")
	if err != nil {
		t.Fatalf("buildXingrenCodexTokenResponse() error = %v", err)
	}
	if response.AccountID != 201 || response.TokenOwnerID != 201 || response.TokenID != 9001 {
		t.Fatalf("unexpected ownership metadata: %+v", response)
	}
	if response.TokenType != "monthly_card" || response.BillingMode != "subscription_only" {
		t.Fatalf("unexpected token metadata: %+v", response)
	}
	if response.Key == "" || response.MaskedKey == "" || response.Key == response.MaskedKey {
		t.Fatalf("expected full and masked keys to differ: %+v", response)
	}
}

func TestBuildXingrenCodexTokenResponseRejectsCrossUserToken(t *testing.T) {
	token := &model.Token{Id: 9002, UserId: 202, Key: "test-key-abcdefghijklmnopqrstuvwxyz", Name: "星人 Codex 文本令牌"}

	_, err := buildXingrenCodexTokenResponse(201, token, "standard", "account_preference", "gpt-6.1-sol", "https://api.aiphui.top/v1")
	if err == nil {
		t.Fatal("expected cross-user token ownership to be rejected")
	}
}

func TestBuildXingrenCodexTokenResponseRejectsInvalidBillingMetadata(t *testing.T) {
	token := &model.Token{Id: 9003, UserId: 203, Key: "test-key-abcdefghijklmnopqrstuvwxyz", Name: "月卡专用 Key"}

	_, err := buildXingrenCodexTokenResponse(203, token, "monthly_card", "account_preference", "gpt-6.1-sol", "https://api.aiphui.top/v1")
	if err == nil {
		t.Fatal("expected invalid monthly-card billing metadata to be rejected")
	}
}

func TestBuildXingrenCodexTokenResponseRejectsEmptyKey(t *testing.T) {
	for _, key := range []string{"", " \t\n "} {
		token := &model.Token{Id: 9004, UserId: 204, Key: key, Name: "月卡专用 Key"}
		_, err := buildXingrenCodexTokenResponse(204, token, "monthly_card", "subscription_only", "gpt-6.1-sol", "https://api.aiphui.top/v1")
		if err == nil {
			t.Fatal("expected empty token key to be rejected")
		}
	}
}

func TestXingrenCodexTokenNameIncludesAccountID(t *testing.T) {
	name := xingrenCodexTokenName(204)
	if !strings.Contains(name, "账户204") {
		t.Fatalf("xingrenCodexTokenName() = %q, want account id", name)
	}
}

func setupXingrenCodexTokenHandlerTestDB(t *testing.T) {
	t.Helper()
	originalDB := model.DB
	originalLogDB := model.LOG_DB
	originalRedisEnabled := common.RedisEnabled
	dsn := fmt.Sprintf("file:%s?mode=memory&cache=shared", strings.ReplaceAll(t.Name(), "/", "_"))
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Fatalf("open handler test database: %v", err)
	}
	if err := db.AutoMigrate(&model.User{}, &model.Token{}, &model.SubscriptionPlan{}, &model.UserSubscription{}, &model.Ability{}, &model.Channel{}); err != nil {
		t.Fatalf("migrate handler test database: %v", err)
	}
	model.DB = db
	model.LOG_DB = nil
	common.RedisEnabled = false
	t.Cleanup(func() {
		model.DB = originalDB
		model.LOG_DB = originalLogDB
		common.RedisEnabled = originalRedisEnabled
	})
}

func createXingrenCodexHandlerUser(t *testing.T, userID int, planID int, subscriptionID int, planTitle string, currency string, priceAmount float64) {
	t.Helper()
	if err := model.DB.Create(&model.User{
		Id:       userID,
		Username: fmt.Sprintf("codex-handler-user-%d", userID),
		AffCode:  fmt.Sprintf("codex-handler-aff-%d", userID),
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
		Group:    "default",
	}).Error; err != nil {
		t.Fatalf("create handler user: %v", err)
	}
	if planID <= 0 {
		return
	}
	if err := model.DB.Create(&model.SubscriptionPlan{
		Id:          planID,
		Title:       planTitle,
		PriceAmount: priceAmount,
		Currency:    currency,
		Enabled:     true,
		TotalAmount: 1_000_000,
	}).Error; err != nil {
		t.Fatalf("create handler subscription plan: %v", err)
	}
	if err := model.DB.Create(&model.UserSubscription{
		Id:                 subscriptionID,
		UserId:             userID,
		PlanId:             planID,
		Status:             "active",
		StartTime:          time.Now().Add(-time.Hour).Unix(),
		EndTime:            time.Now().Add(30 * 24 * time.Hour).Unix(),
		MonthlyAmountTotal: 1_000_000,
	}).Error; err != nil {
		t.Fatalf("create handler subscription: %v", err)
	}
}

func callXingrenCodexTokenHandler(t *testing.T, userID int) (int, xingrenCodexTokenResponse) {
	return callXingrenCodexTokenRoute(t, userID, userID, "gpt-6.1-sol")
}

func callXingrenCodexTokenRoute(t *testing.T, sessionUserID int, headerUserID int, modelName string) (int, xingrenCodexTokenResponse) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	t.Setenv("XINGREN_API_ONBOARDING_ASSISTANT", "true")
	router := gin.New()
	router.Use(sessions.Sessions("session", cookie.NewStore([]byte("xingren-codex-token-test-session-secret"))))
	router.Use(func(c *gin.Context) {
		session := sessions.Default(c)
		session.Set("username", fmt.Sprintf("codex-handler-user-%d", sessionUserID))
		session.Set("role", common.RoleCommonUser)
		session.Set("id", sessionUserID)
		session.Set("status", common.UserStatusEnabled)
		session.Set("group", "default")
		c.Next()
	})
	RegisterXingrenOnboardingAssistant(router)

	recorder := httptest.NewRecorder()
	body, err := json.Marshal(map[string]string{"model": modelName})
	if err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodPost, "/api/xingren-onboarding-assistant/codex-token", strings.NewReader(string(body)))
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("New-Api-User", fmt.Sprintf("%d", headerUserID))
	router.ServeHTTP(recorder, request)

	var response xingrenCodexTokenResponse
	if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil {
		t.Fatalf("decode handler response: %v", err)
	}
	return recorder.Code, response
}

func TestXingrenOnboardingCodexTokenHandlerRouteRejectsMismatchedAccount(t *testing.T) {
	setupXingrenCodexTokenHandlerTestDB(t)
	createXingrenCodexHandlerUser(t, 804, 904, 1004, "100元月卡", "CNY", 100)

	status, response := callXingrenCodexTokenRoute(t, 804, 15, "gpt-6.1-sol")
	if status != http.StatusUnauthorized || response.Success {
		t.Fatalf("mismatched account status=%d success=%v", status, response.Success)
	}
	var count int64
	if err := model.DB.Model(&model.Token{}).Where("user_id = ?", 804).Count(&count).Error; err != nil {
		t.Fatalf("count mismatched-account tokens: %v", err)
	}
	if count != 0 {
		t.Fatalf("token handler ran for mismatched account; token count=%d", count)
	}
}

func TestXingrenOnboardingCodexTokenHandlerUsesMonthlyCardToken(t *testing.T) {
	setupXingrenCodexTokenHandlerTestDB(t)
	createXingrenCodexHandlerUser(t, 801, 901, 1001, "100元月卡", "CNY", 100)

	status, response := callXingrenCodexTokenHandler(t, 801)
	if status != http.StatusOK || !response.Success {
		t.Fatalf("monthly-card handler status=%d success=%v", status, response.Success)
	}
	if response.AccountID != 801 || response.TokenOwnerID != 801 || response.TokenType != "monthly_card" || response.BillingMode != "subscription_only" {
		t.Fatal("monthly-card handler returned invalid ownership or billing metadata")
	}
	if response.TokenID <= 0 || response.Key == "" || response.MaskedKey == "" || response.Key == response.MaskedKey {
		t.Fatal("monthly-card handler returned invalid token fields")
	}
}

func TestXingrenOnboardingCodexTokenHandlerSelectsMonthlyCardGemini(t *testing.T) {
	setupXingrenCodexTokenHandlerTestDB(t)
	createXingrenCodexHandlerUser(t, 805, 905, 1005, "100元月卡", "CNY", 100)

	status, response := callXingrenCodexTokenRoute(t, 805, 805, "gemini-4-neon")
	if status != http.StatusOK || !response.Success || response.Model != "gemini-4-neon" || response.BillingMode != "subscription_only" {
		t.Fatalf("monthly-card Gemini handler status=%d success=%v model=%q billing=%q", status, response.Success, response.Model, response.BillingMode)
	}
}

func TestXingrenOnboardingCodexTokenHandlerUsesStandardTokenForHighPriceNonMonthlyPlan(t *testing.T) {
	setupXingrenCodexTokenHandlerTestDB(t)
	createXingrenCodexHandlerUser(t, 802, 902, 1002, "企业年度套餐", "CNY", 50_000)

	status, response := callXingrenCodexTokenHandler(t, 802)
	if status != http.StatusOK || !response.Success {
		t.Fatalf("standard handler status=%d success=%v", status, response.Success)
	}
	if response.AccountID != 802 || response.TokenOwnerID != 802 || response.TokenType != "standard" || response.BillingMode != "account_preference" {
		t.Fatal("standard handler returned invalid ownership or billing metadata")
	}
	if !strings.Contains(response.TokenName, "账户802") {
		t.Fatal("standard handler token name does not identify its account")
	}
}

func TestXingrenOnboardingCodexTokenHandlerSeedsRoutableGeminiForStandardToken(t *testing.T) {
	setupXingrenCodexTokenHandlerTestDB(t)
	createXingrenCodexHandlerUser(t, 806, 0, 0, "", "", 0)
	for _, spec := range []struct {
		model  string
		group  string
		status int
	}{
		{"gemini-4-neon", "default", common.ChannelStatusEnabled},
		{"gemini-4-hydrogen", "plus", common.ChannelStatusEnabled},
		{"gemini-4-argon", "default", common.ChannelStatusManuallyDisabled},
	} {
		tag := "xingren-zwaca-" + spec.model
		channel := model.Channel{Type: constant.ChannelTypeOpenAI, Status: spec.status, Tag: &tag}
		if err := model.DB.Create(&channel).Error; err != nil {
			t.Fatal(err)
		}
		ability := model.Ability{Group: spec.group, Model: spec.model, ChannelId: channel.Id, Enabled: true}
		if err := model.DB.Create(&ability).Error; err != nil {
			t.Fatal(err)
		}
	}

	status, response := callXingrenCodexTokenHandler(t, 806)
	if status != http.StatusOK || !response.Success || response.BillingMode != "account_preference" {
		t.Fatalf("standard handler status=%d success=%v billing=%q", status, response.Success, response.BillingMode)
	}
	var token model.Token
	if err := model.DB.First(&token, response.TokenID).Error; err != nil {
		t.Fatal(err)
	}
	want := "gpt-6.1-sol," + xingrenCodexImage15KModel + ",gemini-4-neon"
	if token.ModelLimits != want {
		t.Fatalf("new Codex token model limits = %q, want %q", token.ModelLimits, want)
	}
}

func TestXingrenOnboardingCodexTokenHandlerRejectsDisabledMonthlyCardToken(t *testing.T) {
	setupXingrenCodexTokenHandlerTestDB(t)
	createXingrenCodexHandlerUser(t, 803, 903, 1003, "100元月卡", "CNY", 100)
	disabled := service.BuildMonthlyCardToken(803, "disabled-handler-monthly-key")
	disabled.Status = common.TokenStatusDisabled
	if err := model.DB.Create(&disabled).Error; err != nil {
		t.Fatalf("create disabled monthly-card token: %v", err)
	}

	status, response := callXingrenCodexTokenHandler(t, 803)
	if status != http.StatusConflict || response.Success {
		t.Fatalf("disabled-token handler status=%d success=%v", status, response.Success)
	}
	var count int64
	if err := model.DB.Model(&model.Token{}).Where("user_id = ?", 803).Count(&count).Error; err != nil {
		t.Fatalf("count disabled user tokens: %v", err)
	}
	if count != 1 {
		t.Fatalf("disabled monthly-card token was replaced; token count=%d", count)
	}
}

func TestXingrenCodexFrontendRejectsInvalidPayloadBeforeConfiguration(t *testing.T) {
	source, err := os.ReadFile("web/xingren-api-onboarding-assistant.js")
	if err != nil {
		t.Fatalf("read onboarding assistant source: %v", err)
	}
	text := string(source)
	for _, marker := range []string{
		"codexModel: \"gpt-6-astra\"",
		"fallbackCodexModel: \"gpt-6.1-sol\"",
		"model_provider = \"aiphui\"",
		"api_key_model_discovery = true",
		"model_catalog_url = \"' + CONFIG.baseUrl + '/models\"",
		"[model_providers.aiphui.auth]",
		"aiphui_api_key",
		"function validateCodexTokenPayload(payload, userId)",
		"return validateCodexTokenPayload(payload, userId);",
		"state.generatedKey = \"\";",
		"state.generatedKey = payload.key;",
	} {
		if !strings.Contains(text, marker) {
			t.Fatalf("onboarding assistant is missing fail-closed marker %q", marker)
		}
	}
	resetIndex := strings.Index(text, "state.generatedKey = \"\";")
	requestIndex := strings.Index(text, "createCodexToken(state.selectedModel)")
	acceptIndex := strings.Index(text, "state.generatedKey = payload.key;")
	if resetIndex < 0 || requestIndex < 0 || acceptIndex < 0 || resetIndex >= requestIndex || requestIndex >= acceptIndex {
		t.Fatal("onboarding assistant can enter configured state before payload validation")
	}
}

func TestXingrenAssistantCodexConfigRequiresOnlineModelDiscovery(t *testing.T) {
	prompt := xingrenAssistantSystemPrompt()
	for _, marker := range []string{
		"model_catalog_url 是 https://api.aiphui.top/v1/models",
		"features.api_key_model_discovery 必须为 true",
		"api_key_model_discovery = true",
		"model_catalog_url = \"https://api.aiphui.top/v1/models\"",
		"auth.command",
		"不使用 env_key 或 model_catalog_json",
		"~/.codex/aiphui_api_key",
	} {
		if !strings.Contains(prompt, marker) {
			t.Fatalf("onboarding assistant prompt is missing online model discovery marker %q", marker)
		}
	}
}

func TestXingrenAssistantHardcodedConfigRepairsUseOnlineDiscovery(t *testing.T) {
	for _, message := range []string{
		"config/batchwrite failed",
		"Mac 终端 ~/.codex/config.toml",
	} {
		reply := xingrenAssistantKnowledgeReply(message, nil, nil)
		for _, marker := range []string{
			"model_catalog_url",
			"api_key_model_discovery",
			"aiphui_api_key",
		} {
			if !strings.Contains(reply, marker) {
				t.Fatalf("repair reply for %q is missing %q: %s", message, marker, reply)
			}
		}
		if !strings.Contains(reply, "[model_providers.aiphui.auth]") && !strings.Contains(reply, "auth.command") {
			t.Fatalf("repair reply for %q is missing local command-based authentication: %s", message, reply)
		}
		if strings.Contains(reply, "env_key =") || strings.Contains(reply, "model_catalog_json") {
			t.Fatalf("repair reply for %q still recommends static or environment-key configuration: %s", message, reply)
		}
	}
}

func TestXingrenAssistantScreenshotFallbackUsesLocalCredentialFile(t *testing.T) {
	reply := xingrenAssistantScreenshotFallbackReply("Codex 模型列表没有 GPT-6.3")
	for _, marker := range []string{
		"model_catalog_url",
		"api_key_model_discovery",
		"aiphui_api_key",
	} {
		if !strings.Contains(reply, marker) {
			t.Fatalf("screenshot fallback reply is missing %q: %s", marker, reply)
		}
	}
	if !strings.Contains(reply, "[model_providers.aiphui.auth]") && !strings.Contains(reply, "auth.command") {
		t.Fatalf("screenshot fallback reply is missing local command-based authentication: %s", reply)
	}
	if strings.Contains(reply, "测试命令要打印完整") || strings.Contains(reply, "输出完整 API Key") {
		t.Fatalf("screenshot fallback reply must not ask users to print the full API key: %s", reply)
	}
}

func TestXingrenAssistantTLSRepairUsesCanonicalHost(t *testing.T) {
	reply := xingrenAssistantKnowledgeReply("TLS certificate verification failed for https://api.aihui.top/v1/models", nil, nil)
	for _, marker := range []string{
		"https://api.aiphui.top/v1",
		"https://api.aiphui.top/v1/models",
		"不要关闭 TLS 证书校验",
	} {
		if !strings.Contains(reply, marker) {
			t.Fatalf("TLS repair reply is missing %q: %s", marker, reply)
		}
	}
	if !strings.Contains(reply, "不要使用 curl -k") || !strings.Contains(reply, "不要关闭 TLS 证书校验") {
		t.Fatalf("TLS repair reply must explicitly reject bypassing certificate verification: %s", reply)
	}
}

func TestXingrenAssistant401RepairDoesNotExposeCredentials(t *testing.T) {
	reply := xingrenAssistantKnowledgeReply("401", nil, nil)
	for _, marker := range []string{"凭据文件", "不会打印完整 Key", "测试 AIPHUI API"} {
		if !strings.Contains(reply, marker) {
			t.Fatalf("401 repair reply is missing %q: %s", marker, reply)
		}
	}
	if strings.Contains(reply, "AIPHUI_API_KEY") || strings.Contains(reply, "打印完整读取") {
		t.Fatalf("401 repair reply must not recommend environment variables or printing the API key: %s", reply)
	}
}
