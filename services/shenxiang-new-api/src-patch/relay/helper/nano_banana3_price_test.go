package helper

import (
	"bytes"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/dto"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestNanoBanana3MultipartAndProtocolShimReserveSameFourKPrice(t *testing.T) {
	oldQuota, oldRate := common.QuotaPerUnit, operation_setting.USDExchangeRate
	common.QuotaPerUnit, operation_setting.USDExchangeRate = 500000, 7.3
	t.Cleanup(func() { common.QuotaPerUnit, operation_setting.USDExchangeRate = oldQuota, oldRate })
	body := &bytes.Buffer{}
	writer := multipart.NewWriter(body)
	require.NoError(t, writer.WriteField("model", dto.NanoBanana3Model))
	require.NoError(t, writer.WriteField("image_size", "4K"))
	require.NoError(t, writer.WriteField("aspect_ratio", "1:1"))
	require.NoError(t, writer.Close())

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", body)
	c.Request.Header.Set("Content-Type", writer.FormDataContentType())
	storage, err := common.CreateBodyStorage(body.Bytes())
	require.NoError(t, err)
	c.Set(common.KeyBodyStorage, storage)
	t.Cleanup(func() { common.CleanupBodyStorage(c) })
	c.Set("auto_group", "pro")
	request, err := GetAndValidOpenAIImageRequest(c, relayconstant.RelayModeImagesEdits)
	require.NoError(t, err)
	require.Empty(t, request.ImageSize) // base multipart parser does not bind this field
	info := &relaycommon.RelayInfo{OriginModelName: request.Model, Request: request}
	price, err := ModelPriceHelper(c, info, 0, nil)
	require.NoError(t, err)
	require.Equal(t, "4K", request.ImageSize)
	require.Equal(t, 15822, price.QuotaToPreConsume)
	require.Equal(t, 1.0, price.GroupRatioInfo.GroupRatio)
	require.Equal(t, "pro", info.UsingGroup)
	require.Equal(t, "wallet_only", info.UserSetting.BillingPreference)
	require.True(t, info.ForcePreConsume)

	c2, _ := gin.CreateTestContext(nil)
	chatInfo := &relaycommon.RelayInfo{OriginModelName: request.Model, Request: &dto.GeneralOpenAIRequest{}}
	_, err = ModelPriceHelper(c2, chatInfo, 0, nil)
	require.Error(t, err)
	SetNanoBanana3PricingRequest(c2, &dto.ImageRequest{Model: dto.NanoBanana3Model, ImageSize: "4K"})
	chatPrice, err := ModelPriceHelper(c2, chatInfo, 0, nil)
	require.NoError(t, err)
	require.Equal(t, price.QuotaToPreConsume, chatPrice.QuotaToPreConsume)
}
