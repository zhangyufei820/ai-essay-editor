package relay

import (
	"bufio"
	"bytes"
	"encoding/base64"
	"errors"
	"fmt"
	"image"
	_ "image/jpeg"
	"io"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
)

const flux31MaxResponseBytes = 16 << 20

func flux31ImageResult(body []byte, expected image.Point) (*dto.ImageResponse, error) {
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
	if err != nil || cfg.Width != expected.X || cfg.Height != expected.Y {
		return nil, errors.New("FLUX 3.1 返回了无效图片或尺寸不符")
	}
	if _, format, err := image.Decode(bytes.NewReader(imageData)); err != nil || format != "jpeg" {
		return nil, errors.New("FLUX 3.1 返回了无效图片")
	}
	return &dto.ImageResponse{
		Created: response.Created,
		Data:    []dto.ImageData{{B64Json: strings.TrimSpace(item.B64Json), RevisedPrompt: item.RevisedPrompt}},
	}, nil
}

// Rebuild the request with only fixed-price fields. In particular, never forward the
// local routing group, uploaded filename, client-provided MIME type or a mask.
func flux31UpstreamBody(c *gin.Context, request *dto.ImageRequest, edit bool) ([]byte, error) {
	if !edit {
		return common.Marshal(gin.H{
			"model": dto.Flux31Model, "prompt": strings.TrimSpace(request.Prompt),
			"size": request.Size, "response_format": "b64_json", "n": 1,
		})
	}
	form := c.Request.MultipartForm
	if form == nil {
		return nil, errors.New("missing edit form")
	}
	files := form.File["image"]
	if len(files) == 0 {
		files = form.File["image[]"]
	}
	if len(files) != 1 {
		return nil, errors.New("missing reference image")
	}
	file, err := files[0].Open()
	if err != nil {
		return nil, err
	}
	defer file.Close()
	reader := bufio.NewReader(file)
	head, err := reader.Peek(512)
	if err != nil && err != io.EOF {
		return nil, err
	}
	mimeType := http.DetectContentType(head)
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	fields := map[string]string{
		"model": dto.Flux31Model, "prompt": strings.TrimSpace(request.Prompt),
		"size": request.Size, "response_format": "b64_json", "n": "1",
	}
	for key, value := range fields {
		if err := writer.WriteField(key, value); err != nil {
			return nil, err
		}
	}
	header := make(textproto.MIMEHeader)
	header.Set("Content-Type", mimeType)
	header.Set("Content-Disposition", fmt.Sprintf(`form-data; name="image"; filename="reference.%s"`, strings.TrimPrefix(mimeType, "image/")))
	part, err := writer.CreatePart(header)
	if err != nil {
		return nil, err
	}
	if _, err = io.Copy(part, reader); err != nil {
		return nil, err
	}
	if err = writer.Close(); err != nil {
		return nil, err
	}
	c.Request.Header.Set("Content-Type", writer.FormDataContentType())
	return body.Bytes(), nil
}

func relayFlux31Image(c *gin.Context, info *relaycommon.RelayInfo, request *dto.ImageRequest) *types.NewAPIError {
	c.Header("X-AIPHUI-Retryable", "false")
	fail := func(message string, status int) *types.NewAPIError {
		return types.NewErrorWithStatusCode(errors.New(message), types.ErrorCodeBadResponseBody, status, types.ErrOptionWithSkipRetry())
	}
	if info.ApiType != constant.APITypeOpenAI || info.UpstreamModelName != dto.Flux31Model {
		return fail("FLUX 3.1 渠道暂不可用", http.StatusServiceUnavailable)
	}
	body, err := flux31UpstreamBody(c, request, info.RelayMode == relayconstant.RelayModeImagesEdits)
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
	size := dto.Flux31Size(request.Size)
	result, err := flux31ImageResult(data, size)
	if err != nil {
		return fail(err.Error(), http.StatusBadGateway)
	}
	usage := &dto.Usage{}
	service.RecordFlux31ImageOutput(c, size)
	if err := service.PostTextConsumeQuota(c, info, usage, []string{fmt.Sprintf("交付一张 %d×%d 图片", size.X, size.Y)}); err != nil {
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
