package sora

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"

	"github.com/QuantumNous/new-api/dto"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func happyWanTestContext(t *testing.T, body string) *gin.Context {
	t.Helper()
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/videos", strings.NewReader(body))
	c.Request.Header.Set("Content-Type", "application/json")
	t.Cleanup(func() { common.CleanupBodyStorage(c) })
	return c
}

func TestHappyWanNormalizesAndPricesVideoRequests(t *testing.T) {
	exchange := operation_setting.USDExchangeRate
	if exchange <= 0 {
		exchange = 7.3
	}
	for _, tc := range []struct {
		model      string
		resolution string
		cny        float64
	}{
		{dto.HappyWanModel, "480P", 0.66},
		{dto.HappyWanModel, "720P", 1.32},
		{dto.HappyWanModel, "1080P", 2.64},
		{dto.HappyWanPrimeModel, "480P", 0.99},
		{dto.HappyWanPrimeModel, "720P", 1.98},
		{dto.HappyWanPrimeModel, "1080P", 3.96},
	} {
		t.Run(tc.model+"/"+tc.resolution, func(t *testing.T) {
			c := happyWanTestContext(t, `{"model":"`+tc.model+`","prompt":"  A paper boat  ","duration":2,"resolution":"`+strings.ToLower(tc.resolution)+`","ratio":"16:9"}`)

			info := &relaycommon.RelayInfo{OriginModelName: tc.model, UserId: 7, TaskRelayInfo: &relaycommon.TaskRelayInfo{}, ChannelMeta: &relaycommon.ChannelMeta{
				UpstreamModelName: tc.model,
			}}
			adaptor := &TaskAdaptor{}
			require.Nil(t, adaptor.ValidateRequestAndSetAction(c, info))
			body, err := adaptor.BuildRequestBody(c, info)
			require.NoError(t, err)
			raw, err := io.ReadAll(body)
			require.NoError(t, err)
			require.JSONEq(t, `{"model":"`+tc.model+`","prompt":"A paper boat","duration":2,"resolution":"`+tc.resolution+`","ratio":"16:9"}`, string(raw))
			price, err := helper.ModelPriceHelperPerCall(c, info)
			require.NoError(t, err)
			require.Equal(t, 1.0, price.GroupRatioInfo.GroupRatio)
			require.Equal(t, "wallet_only", info.UserSetting.BillingPreference)
			require.InDelta(t, tc.cny, float64(price.Quota)*exchange/common.QuotaPerUnit, exchange/common.QuotaPerUnit/2)
			require.Empty(t, adaptor.EstimateBilling(c, info))
		})
	}
}

func TestHappyWanRejectsInvalidOrUnpricedInputs(t *testing.T) {
	valid := `{"model":"happywan","prompt":"A paper boat","duration":2,"resolution":"480P","ratio":"16:9"}`
	for _, body := range []string{
		strings.Replace(valid, `"duration":2`, `"duration":-1`, 1),
		strings.Replace(valid, `"duration":2`, `"duration":46`, 1),
		strings.Replace(valid, `"duration":2`, `"duration":2.5`, 1),
		strings.Replace(valid, `"duration":2,`, "", 1),
		strings.Replace(valid, `"480P"`, `"4K"`, 1),

		strings.Replace(valid, `"16:9"`, `"adaptive"`, 1),

		strings.Replace(valid, `"A paper boat"`, `""`, 1),
		strings.TrimSuffix(valid, "}") + `,"reference_videos":["https://example.org/reference.mp4"]}`,
	} {
		c := happyWanTestContext(t, body)
		info := &relaycommon.RelayInfo{OriginModelName: dto.HappyWanModel}
		rejected := (&TaskAdaptor{}).ValidateRequestAndSetAction(c, info)
		require.NotNil(t, rejected, body)
		require.Equal(t, http.StatusBadRequest, rejected.StatusCode)
	}
}

func TestHappyWanForwardsReferencesAndExplicitFalse(t *testing.T) {
	body := `{"model":"happywan","prompt":"A paper boat","duration":2,"resolution":"720P","ratio":"9:16","reference_images":["https://example.org/boat.png"],"watermark":false,"audio":false}`
	ctx := happyWanTestContext(t, body)
	info := &relaycommon.RelayInfo{OriginModelName: dto.HappyWanModel, TaskRelayInfo: &relaycommon.TaskRelayInfo{}, ChannelMeta: &relaycommon.ChannelMeta{UpstreamModelName: dto.HappyWanModel}}
	require.Nil(t, validateHappyWanRequest(ctx, info))
	out, err := buildHappyWanRequestBody(ctx, info)
	require.NoError(t, err)
	raw, err := io.ReadAll(out)
	require.NoError(t, err)
	require.JSONEq(t, body, string(raw))
	for _, invalid := range []string{
		strings.Replace(body, "https://example.org/boat.png", "http://localhost/boat.png", 1),
		strings.TrimSuffix(body, "}") + `,"first_frame":"https://example.org/boat.png"}`,
	} {
		require.NotNil(t, validateHappyWanRequest(happyWanTestContext(t, invalid), info))
	}
}

func TestHappyWanPreservesSparseFrameRoles(t *testing.T) {
	for _, frames := range []string{
		`"first_frame":"https://example.org/first.png"`,
		`"last_frame":"https://example.org/last.png"`,
		`"first_frame":"https://example.org/first.png","last_frame":"https://example.org/last.png"`,
	} {
		body := `{"model":"happywan-prime","prompt":"A boat","duration":2,"resolution":"480P","ratio":"4:3",` + frames + `}`
		ctx := happyWanTestContext(t, body)
		info := &relaycommon.RelayInfo{
			OriginModelName: dto.HappyWanPrimeModel,
			TaskRelayInfo:   &relaycommon.TaskRelayInfo{},
			ChannelMeta:     &relaycommon.ChannelMeta{UpstreamModelName: dto.HappyWanPrimeModel},
		}
		require.Nil(t, validateHappyWanRequest(ctx, info))
		out, err := buildHappyWanRequestBody(ctx, info)
		require.NoError(t, err)
		raw, err := io.ReadAll(out)
		require.NoError(t, err)
		require.JSONEq(t, body, string(raw))
	}
}
