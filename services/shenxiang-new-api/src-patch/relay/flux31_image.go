package relay

import (
	"bytes"
	"encoding/base64"
	"errors"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"net/http"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
)

const flux31MaxResponseBytes = 16 << 20

func flux31ImageResult(body []byte) (*dto.ImageResponse, error) {
	var response struct {
		dto.ImageResponse
		Error *types.OpenAIError `json:"error"`
	}
	if err := common.Unmarshal(body, &response); err != nil || response.Error != nil || len(response.Data) != 1 {
		return nil, errors.New("FLUX 3.1 未返回一张有效图片")
	}
	item := response.Data[0]
	imageData, err := base64.StdEncoding.DecodeString(strings.TrimSpace(item.B64Json))
	if err != nil {
		return nil, errors.New("FLUX 3.1 返回了无效图片")
	}
	reader := bytes.NewReader(imageData)
	cfg, _, err := image.DecodeConfig(reader)
	if err != nil || cfg.Width != 1024 || cfg.Height != 1024 {
		return nil, errors.New("FLUX 3.1 返回了无效图片或尺寸不符")
	}
	if _, format, err := image.Decode(bytes.NewReader(imageData)); err != nil || format != "jpeg" && format != "png" {
		return nil, errors.New("FLUX 3.1 返回了无效图片")
	}
	return &dto.ImageResponse{
		Created: response.Created,
		Data:    []dto.ImageData{{B64Json: strings.TrimSpace(item.B64Json), RevisedPrompt: item.RevisedPrompt}},
	}, nil
}

func relayFlux31Image(c *gin.Context, info *relaycommon.RelayInfo, request *dto.ImageRequest) *types.NewAPIError {
	c.Header("X-AIPHUI-Retryable", "false")
	fail := func(message string, status int) *types.NewAPIError {
		return types.NewErrorWithStatusCode(errors.New(message), types.ErrorCodeBadResponseBody, status, types.ErrOptionWithSkipRetry())
	}
	if info.ApiType != constant.APITypeOpenAI || info.UpstreamModelName != dto.Flux31Model {
		return fail("FLUX 3.1 渠道暂不可用", http.StatusServiceUnavailable)
	}
	// Only forward fields with verified generation and pricing semantics.
	body, err := common.Marshal(gin.H{
		"model": dto.Flux31Model, "prompt": strings.TrimSpace(request.Prompt),
		"n": 1, "size": "1024x1024", "response_format": "b64_json",
	})
	if err != nil {
		return fail("FLUX 3.1 图片请求格式无效", http.StatusBadRequest)
	}
	adaptor := GetAdaptor(info.ApiType)
	adaptor.Init(info)
	info.UpstreamRequestBodySize = int64(len(body))
	recordPlaygroundImageRequestLog(c, info, request)
	raw, err := adaptor.DoRequest(c, info, bytes.NewReader(body))
	resp, ok := raw.(*http.Response)
	if err != nil || !ok || resp == nil || resp.Body == nil {
		return fail("FLUX 3.1 图片服务暂不可用", http.StatusBadGateway)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fail("FLUX 3.1 图片服务未完成本次生成", http.StatusBadGateway)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, flux31MaxResponseBytes+1))
	if err != nil || len(data) > flux31MaxResponseBytes {
		return fail("FLUX 3.1 图片响应读取失败或超出限制", http.StatusBadGateway)
	}
	result, err := flux31ImageResult(data)
	if err != nil {
		return fail(err.Error(), http.StatusBadGateway)
	}
	usage := &dto.Usage{}
	service.RecordFlux31ImageOutput(c)
	if err := service.PostTextConsumeQuota(c, info, usage, []string{"生成一张 1024×1024 图片"}); err != nil {
		return fail("FLUX 3.1 图片结算暂时失败", http.StatusServiceUnavailable)
	}
	if callback, ok := c.Get(PlaygroundImageResponseCaptureKey); ok {
		if capture, ok := callback.(func(*dto.ImageRequest, *dto.Usage)); ok {
			capture(request, usage)
		}
	}
	c.JSON(http.StatusOK, result)
	return nil
}
