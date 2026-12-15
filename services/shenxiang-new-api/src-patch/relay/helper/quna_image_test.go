package helper

import (
	"bytes"
	"image"
	"image/png"
	"mime/multipart"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/dto"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestQunaImageGenerationValidatesOriginalFields(t *testing.T) {
	const mode = relayconstant.RelayModeImagesGenerations
	for _, tc := range []struct {
		fields string
		valid  bool
	}{
		{`"size":"1024x1024"`, true},
		{`"size":"2048x1152","group":"default","n":1`, true},
		{`"size":"3840x2160","response_format":"b64_json"`, true},
		{`"size":"2048x2048"`, true},
		{`"size":"2160x3840"`, true},
		{`"size":"1248x1664"`, true},
		{`"size":"auto"`, true},
		{`"size":"1025x1024"`, false},
		{`"size":"4096x4096"`, false},
		{`"size":"512x512"`, false},
		{`"size":"3072x512"`, false},
		{`"size":"3840x2160","n":0`, false},
		{`"size":"3840x2160","n":null`, false},
		{`"size":"3840x2160","n":2`, false},
		{`"size":"1024x1024","stream":true`, false},
		{`"size":"1024x1024","image":"url"`, false},
		{`"size":"1024x1024","response_format":"url"`, false},
	} {
		t.Run(tc.fields, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			body := `{"model":"gpt-image-2.5-special","prompt":"sunset",` + tc.fields + `}`
			c.Request = httptest.NewRequest("POST", "/v1/images/generations", strings.NewReader(body))
			c.Request.Header.Set("Content-Type", gin.MIMEJSON)
			request, err := GetAndValidOpenAIImageRequest(c, mode)
			require.NoError(t, err)
			err = ValidateQunaImageRequest(c, request, mode)
			require.Equal(t, tc.valid, err == nil)
		})
	}
}

func TestQunaImageEditRequiresOneValidFile(t *testing.T) {
	var reference bytes.Buffer
	require.NoError(t, png.Encode(&reference, image.NewGray(image.Rect(0, 0, 10, 10))))
	for _, tc := range []struct {
		name   string
		fields []string
		data   []byte
		valid  bool
	}{
		{"one", []string{"image"}, reference.Bytes(), true},
		{"none", nil, nil, false},
		{"two", []string{"image", "image"}, reference.Bytes(), false},
		{"mask", []string{"image", "mask"}, reference.Bytes(), false},
		{"invalid", []string{"image"}, reference.Bytes()[:8], false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var body bytes.Buffer
			writer := multipart.NewWriter(&body)
			for k, v := range map[string]string{"model": dto.QunaImage26Model, "prompt": "edit", "size": "2048x1152", "n": "1"} {
				require.NoError(t, writer.WriteField(k, v))
			}
			for _, field := range tc.fields {
				part, err := writer.CreateFormFile(field, "reference.png")
				require.NoError(t, err)
				_, err = part.Write(tc.data)
				require.NoError(t, err)
			}
			require.NoError(t, writer.Close())
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest("POST", "/v1/images/edits", &body)
			c.Request.Header.Set("Content-Type", writer.FormDataContentType())
			const mode = relayconstant.RelayModeImagesEdits
			request, err := GetAndValidOpenAIImageRequest(c, mode)
			require.NoError(t, err)
			defer c.Request.MultipartForm.RemoveAll()
			err = ValidateQunaImageRequest(c, request, mode)
			require.Equal(t, tc.valid, err == nil)
		})
	}
}

func TestQunaImageFixedWalletPrice(t *testing.T) {
	exchange, unit := operation_setting.USDExchangeRate, common.QuotaPerUnit
	t.Cleanup(func() {
		operation_setting.USDExchangeRate, common.QuotaPerUnit = exchange, unit
	})
	operation_setting.USDExchangeRate, common.QuotaPerUnit = 7.3, 500000
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	for _, name := range []string{dto.QunaImage25Model, dto.QunaImage26Model} {
		info := &relaycommon.RelayInfo{OriginModelName: name}
		_, err := ModelPriceHelperPerCall(c, info)
		require.Error(t, err)
		for _, group := range []string{"default", "standard", "pro", "code", "internal"} {
			for _, mode := range []int{relayconstant.RelayModeImagesGenerations, relayconstant.RelayModeImagesEdits} {
				info.UsingGroup, info.RelayMode = group, mode
				price, err := ModelPriceHelper(c, info, 0, nil)
				require.NoError(t, err)
				require.True(t, price.UsePrice)
				require.True(t, info.ForcePreConsume)
				require.Equal(t, "wallet_only", info.UserSetting.BillingPreference)
				require.Equal(t, 1.0, price.GroupRatioInfo.GroupRatio)
				require.Equal(t, 8219, price.QuotaToPreConsume)
				require.InDelta(t, 0.12, float64(price.QuotaToPreConsume)/common.QuotaPerUnit*operation_setting.USDExchangeRate, 0.00001)
			}
		}
	}
}
