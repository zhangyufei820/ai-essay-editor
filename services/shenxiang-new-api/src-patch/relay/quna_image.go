package relay

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"image"
	_ "image/png"
	"io"
	"mime/multipart"
	"net"
	"net/http"
	"net/textproto"
	"net/url"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
)

const QunaImageCanFallbackKey = "quna_image_can_fallback"

const (
	qunaImageMaxBytes    = 40 << 20
	qunaImageMaxJSONSize = 55 << 20
)

var errQunaImageInvalidOutput = errors.New("返回的图片损坏或尺寸、格式不符合请求")

type qunaImagePayload struct {
	Model          string `json:"model"`
	Prompt         string `json:"prompt"`
	Size           string `json:"size"`
	N              int    `json:"n"`
	ResponseFormat string `json:"response_format"`
}

func qunaImageRequestBody(c *gin.Context, request *dto.ImageRequest, model string, edit bool) ([]byte, string, error) {
	if !edit {
		body, err := common.Marshal(qunaImagePayload{Model: model, Prompt: request.Prompt, Size: request.Size, N: 1, ResponseFormat: "b64_json"})
		return body, gin.MIMEJSON, err
	}
	if c.Request.MultipartForm == nil || len(c.Request.MultipartForm.File["image"]) != 1 {
		return nil, "", errors.New("missing image")
	}
	file, err := c.Request.MultipartForm.File["image"][0].Open()
	if err != nil {
		return nil, "", err
	}
	defer file.Close()
	reader := bufio.NewReader(file)
	head, err := reader.Peek(512)
	if err != nil && err != io.EOF {
		return nil, "", err
	}
	contentType := http.DetectContentType(head)
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	fields := map[string]string{
		"model": model, "prompt": request.Prompt, "size": request.Size, "n": "1", "response_format": "b64_json",
	}
	for key, value := range fields {
		if err := writer.WriteField(key, value); err != nil {
			return nil, "", err
		}
	}
	header := make(textproto.MIMEHeader)
	header.Set("Content-Type", contentType)
	header.Set("Content-Disposition", fmt.Sprintf(`form-data; name="image"; filename="reference.%s"`, strings.TrimPrefix(contentType, "image/")))
	part, err := writer.CreatePart(header)
	if err != nil {
		return nil, "", err
	}
	size, err := io.Copy(part, io.LimitReader(reader, dto.QunaImageReferenceMax+1))
	if err != nil || size > dto.QunaImageReferenceMax {
		return nil, "", errors.New("invalid reference image")
	}
	if err := writer.Close(); err != nil {
		return nil, "", err
	}
	return body.Bytes(), writer.FormDataContentType(), nil
}

func parseQunaImageResult(ctx context.Context, body []byte, expected image.Point, fetch func(context.Context, string) ([]byte, error)) (*dto.ImageResponse, image.Point, error) {
	var response struct {
		dto.ImageResponse
		Error *types.OpenAIError `json:"error"`
	}
	if err := common.Unmarshal(body, &response); err != nil || response.Error != nil || len(response.Data) != 1 {
		return nil, image.Point{}, errors.New("图片服务未返回一张有效图片")
	}
	item := response.Data[0]
	encoded := strings.TrimSpace(item.B64Json)
	var decoded []byte
	var err error
	switch {
	case encoded != "":
		if base64.StdEncoding.DecodedLen(len(encoded)) > qunaImageMaxBytes+2 {
			return nil, image.Point{}, errors.New("图片超出大小限制")
		}
		decoded, err = base64.StdEncoding.DecodeString(encoded)
	case item.Url != "":
		decoded, err = fetch(ctx, item.Url)
		if err != nil {
			return nil, image.Point{}, errors.New("图片下载失败")
		}
	default:
		return nil, image.Point{}, errors.New("图片服务未返回一张有效图片")
	}
	if err != nil || len(decoded) == 0 || len(decoded) > qunaImageMaxBytes {
		return nil, image.Point{}, errQunaImageInvalidOutput
	}
	config, format, err := image.DecodeConfig(bytes.NewReader(decoded))
	actual := image.Pt(config.Width, config.Height)
	if err != nil || format != "png" {
		return nil, image.Point{}, errQunaImageInvalidOutput
	}
	if expected == (image.Point{}) {
		if !dto.QunaImageOutputSizeAllowed(actual) {
			return nil, image.Point{}, errQunaImageInvalidOutput
		}
	} else if actual != expected {
		return nil, image.Point{}, errQunaImageInvalidOutput
	}
	decodedImage, _, err := image.Decode(bytes.NewReader(decoded))
	if err != nil || decodedImage.Bounds().Size() != actual {
		return nil, image.Point{}, errQunaImageInvalidOutput
	}
	if encoded == "" {
		encoded = base64.StdEncoding.EncodeToString(decoded)
	}
	return &dto.ImageResponse{
		Created: response.Created,
		Data:    []dto.ImageData{{B64Json: encoded}},
	}, actual, nil
}

func validateQunaImageURL(u *url.URL) error {
	if u == nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.Fragment != "" ||
		(u.Port() != "" && u.Port() != "443") {
		return errors.New("invalid image URL")
	}
	return nil
}

func dialQunaImageURL(ctx context.Context, network, addr string) (net.Conn, error) {
	host, port, err := net.SplitHostPort(addr)
	if err != nil || port != "443" {
		return nil, errors.New("invalid image host")
	}
	addresses, err := net.DefaultResolver.LookupIPAddr(ctx, host)
	if err != nil || len(addresses) == 0 {
		return nil, errors.New("unavailable image host")
	}
	policy := common.SSRFProtection{}
	for _, address := range addresses {
		if address.Zone != "" || !address.IP.IsGlobalUnicast() || !policy.IsIPAccessAllowed(address.IP) {
			return nil, errors.New("image host is not public")
		}
	}
	dialer := &net.Dialer{Timeout: 8 * time.Second}
	for _, address := range addresses {
		conn, err := dialer.DialContext(ctx, network, net.JoinHostPort(address.IP.String(), port))
		if err == nil {
			return conn, nil
		}
	}
	return nil, errors.New("unreachable image host")
}

var qunaImageFetchClient = &http.Client{
	Timeout: 30 * time.Second,
	Transport: &http.Transport{
		DialContext:         dialQunaImageURL,
		TLSHandshakeTimeout: 8 * time.Second,
		IdleConnTimeout:     30 * time.Second,
		MaxIdleConns:        8,
	},
	CheckRedirect: func(request *http.Request, via []*http.Request) error {
		if len(via) >= 3 {
			return errors.New("too many image redirects")
		}
		request.Header.Del("Referer")
		return validateQunaImageURL(request.URL)
	},
}

func fetchQunaImage(ctx context.Context, rawURL string) ([]byte, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil || validateQunaImageURL(request.URL) != nil {
		return nil, errors.New("invalid image URL")
	}
	response, err := qunaImageFetchClient.Do(request)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil, errors.New("image download failed")
	}
	return io.ReadAll(io.LimitReader(response.Body, qunaImageMaxBytes+1))
}

func relayQunaImage(c *gin.Context, info *relaycommon.RelayInfo, request *dto.ImageRequest) *types.NewAPIError {
	fail := func(message string, status int) *types.NewAPIError {
		return types.NewErrorWithStatusCode(errors.New(message), types.ErrorCodeBadResponseBody, status, types.ErrOptionWithSkipRetry())
	}
	if info.ApiType != constant.APITypeOpenAI || info.ChannelBaseUrl != dto.QunaImageBaseURL ||
		!dto.QunaImageMatchesSeries(info.OriginModelName, info.UpstreamModelName) {
		return fail("图片渠道暂不可用", http.StatusServiceUnavailable)
	}
	if err := service.CheckpointQunaImageReservation(c, info); err != nil {
		return fail("图片费用预留失败", http.StatusServiceUnavailable)
	}
	edit := info.RelayMode == relayconstant.RelayModeImagesEdits
	body, contentType, err := qunaImageRequestBody(c, request, info.UpstreamModelName, edit)
	if err != nil {
		return fail("图片请求格式无效", http.StatusBadRequest)
	}
	path := "/v1/images/generations"
	if edit {
		path = "/v1/images/edits"
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 10*time.Minute)
	defer cancel()
	outbound, err := http.NewRequestWithContext(ctx, http.MethodPost, dto.QunaImageBaseURL+path, bytes.NewReader(body))
	if err != nil {
		return fail("图片请求格式无效", http.StatusBadRequest)
	}
	outbound.Header.Set("Content-Type", contentType)
	outbound.Header.Set("Accept", "application/json")
	outbound.Header.Set("Authorization", "Bearer "+info.ApiKey)
	client := service.GetHttpClient()
	if client == nil {
		client = http.DefaultClient
	}
	upstreamClient := *client
	upstreamClient.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }

	recordPlaygroundImageRequestLog(c, info, request)
	response, err := upstreamClient.Do(outbound)
	if err != nil {
		if errors.Is(err, context.DeadlineExceeded) {
			return fail("图片服务响应超时，受理状态暂无法确认", http.StatusGatewayTimeout)
		}
		return fail("图片服务受理状态暂无法确认", http.StatusBadGateway)
	}
	defer response.Body.Close()
	if response.StatusCode == http.StatusTooManyRequests {
		// A rate-limit response explicitly rejects this submission.
		c.Set(QunaImageCanFallbackKey, true)
		return fail("图片服务请求过多，请稍后再试", http.StatusTooManyRequests)
	}
	if response.StatusCode != http.StatusOK {
		status := http.StatusBadGateway
		if response.StatusCode == http.StatusGatewayTimeout || response.StatusCode == http.StatusRequestTimeout {
			status = http.StatusGatewayTimeout
		}
		return fail("图片服务未完成本次请求", status)
	}
	data, err := io.ReadAll(io.LimitReader(response.Body, qunaImageMaxJSONSize+1))
	if err != nil || len(data) > qunaImageMaxJSONSize {
		return fail("图片响应无法读取或超出限制", http.StatusBadGateway)
	}
	size := dto.QunaImageSize(request.Size)
	result, size, err := parseQunaImageResult(ctx, data, size, fetchQunaImage)
	if err != nil {
		// A completed but unusable image can be retried. A dropped connection,
		// unreadable response or failed URL download leaves delivery uncertain.
		c.Set(QunaImageCanFallbackKey, errors.Is(err, errQunaImageInvalidOutput))
		return fail(err.Error(), http.StatusBadGateway)
	}
	usage := &dto.Usage{}
	service.RecordQunaImageOutput(c, size)
	if err := service.PostTextConsumeQuota(c, info, usage, []string{fmt.Sprintf("已验证一张 %d×%d 图片", size.X, size.Y)}); err != nil {
		return fail("图片结算暂时失败", http.StatusServiceUnavailable)
	}
	if callback, ok := c.Get(PlaygroundImageResponseCaptureKey); ok {
		if capture, ok := callback.(func(*dto.ImageRequest, *dto.Usage)); ok {
			request.Model = info.OriginModelName
			capture(request, usage)
		}
	}
	c.JSON(http.StatusOK, result)
	return nil
}
