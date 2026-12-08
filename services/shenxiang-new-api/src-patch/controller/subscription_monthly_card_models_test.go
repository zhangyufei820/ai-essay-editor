package controller

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestGetSubscriptionPlansShowsMonthlyCardModelCoverage(t *testing.T) {
	db := openTokenControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.SubscriptionPlan{}))
	payment := operation_setting.GetPaymentSetting()
	original := *payment
	t.Cleanup(func() { *payment = original })
	payment.ComplianceConfirmed = true
	payment.ComplianceTermsVersion = operation_setting.CurrentComplianceTermsVersion

	plans := []model.SubscriptionPlan{
		{Title: "¥100 月卡", Currency: "CNY", Enabled: true, SortOrder: 3},
		{Title: "普通订阅", Currency: "CNY", Enabled: true, SortOrder: 2},
		{Title: "VIP 旧版 ¥500 月卡", Currency: "CNY", Enabled: true, SortOrder: 1},
	}
	require.NoError(t, db.Create(&plans).Error)
	require.NoError(t, db.Model(&plans[2]).Update("enabled", false).Error)

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	GetSubscriptionPlans(ctx)

	require.Equal(t, http.StatusOK, recorder.Code)
	var response struct {
		Success bool                  `json:"success"`
		Data    []SubscriptionPlanDTO `json:"data"`
	}
	require.NoError(t, json.Unmarshal(recorder.Body.Bytes(), &response))
	require.True(t, response.Success)
	require.Len(t, response.Data, 2)
	require.Equal(t, plans[0].Title, response.Data[0].Plan.Title)
	require.Equal(t, service.MonthlyCardAllowedModels(), response.Data[0].MonthlyCardModels)
	require.Contains(t, response.Data[0].MonthlyCardModels, "claude-opus-5-5")
	require.Subset(t, response.Data[0].MonthlyCardModels, []string{
		"gemini-4-neon", "gemini-4-hydrogen", "gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.6-flash",
	})
	require.NotContains(t, response.Data[0].MonthlyCardModels, "gemini-4-argon")
	require.Equal(t, plans[1].Title, response.Data[1].Plan.Title)
	require.Empty(t, response.Data[1].MonthlyCardModels)
}
