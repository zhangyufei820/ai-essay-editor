package service

import (
	"testing"

	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
)

func TestClaudeTieredBillingNormalizesCacheWriteBuckets(t *testing.T) {
	expr := `tier("base", p * 3.6 + c * 18 + cr * 0.36 + cc * 4.5 + cc1h * 7.2)`
	usedVars := billingexpr.UsedVars(expr)
	tests := []struct {
		name     string
		semantic string
		input    int
		total    int
		fiveMin  int
		oneHour  int
		wantFive float64
		wantOne  float64
	}{
		{name: "compatible split", semantic: "openai", input: 1000, total: 500, fiveMin: 70, oneHour: 100, wantFive: 400, wantOne: 100},
		{name: "compatible split without aggregate", semantic: "openai", input: 1000, fiveMin: 400, oneHour: 100, wantFive: 400, wantOne: 100},
		{name: "native split", semantic: "anthropic", input: 300, total: 500, fiveMin: 70, oneHour: 100, wantFive: 400, wantOne: 100},
		{name: "native aggregate only", semantic: "anthropic", input: 300, total: 500, wantFive: 500},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			usage := &dto.Usage{
				PromptTokens:                test.input,
				CompletionTokens:            10,
				UsageSemantic:               test.semantic,
				ClaudeCacheCreation5mTokens: test.fiveMin,
				ClaudeCacheCreation1hTokens: test.oneHour,
				PromptTokensDetails: dto.InputTokenDetails{
					CachedTokens:         200,
					CachedCreationTokens: test.total,
				},
			}
			params := BuildTieredTokenParams(usage, test.semantic == "anthropic", usedVars)
			if params.P != 300 || params.C != 10 || params.CR != 200 || params.CC != test.wantFive || params.CC1h != test.wantOne || params.Len != 1000 {
				t.Fatalf("unexpected normalized token usage: %+v", params)
			}
			cost, _, err := billingexpr.RunExpr(expr, params)
			want := 300*3.6 + 10*18 + 200*.36 + test.wantFive*4.5 + test.wantOne*7.2
			if err != nil || cost != want {
				t.Fatalf("cost = %v, want %v, error: %v", cost, want, err)
			}
		})
	}
}
