package gemini

import (
	"errors"
	"io"
	"net/http"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/dto"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
)

func nanoBanana3NativeHandler(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response) (*dto.Usage, *types.NewAPIError) {
	defer service.CloseResponseBodyGracefully(resp)
	reject := func(err error) (*dto.Usage, *types.NewAPIError) {
		return nil, types.NewErrorWithStatusCode(err, types.ErrorCodeBadResponseBody, http.StatusBadGateway, types.ErrOptionWithSkipRetry())
	}
	request, ok := helper.NanoBanana3PricingRequest(c, info.Request)
	if !ok {
		return reject(errors.New("缺少 Nano Banana 3 计费参数"))
	}
	limit := nanoBanana3ResponseLimit(c, request)
	body, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil || int64(len(body)) > limit {
		return reject(errors.New("Nano Banana 3 图片响应读取失败或超出限制"))
	}
	var response dto.GeminiChatResponse
	if err := common.Unmarshal(body, &response); err != nil {
		return reject(errors.New("Nano Banana 3 图片响应格式无效"))
	}
	if _, err := ValidateNanoBanana3ImageData(c, request, response); err != nil {
		return reject(err)
	}
	usage := buildUsageFromGeminiResponse(c, info, &response)
	service.IOCopyBytesGracefully(c, resp, body)
	return &usage, nil
}
