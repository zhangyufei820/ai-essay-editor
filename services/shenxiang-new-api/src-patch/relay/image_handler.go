package relay

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/model_setting"
	"github.com/QuantumNous/new-api/types"

	"github.com/gin-gonic/gin"
)

const (
	playgroundImageRequestLogKey      = "playground_image_request_log_recorded"
	PlaygroundImageResponseCaptureKey = "playground_image_response_capture"
)

func recordPlaygroundImageRequestLog(c *gin.Context, info *relaycommon.RelayInfo, request *dto.ImageRequest) {
	if c == nil || c.Request == nil || c.Request.URL == nil || info == nil || request == nil {
		return
	}
	path := c.Request.URL.Path
	if !strings.HasPrefix(path, "/pg/images/") {
		return
	}
	if _, exists := c.Get(playgroundImageRequestLogKey); exists {
		return
	}
	c.Set(playgroundImageRequestLogKey, true)

	workflow := "文生图"
	if strings.HasPrefix(path, "/pg/images/edits") {
		workflow = "图像修改"
	}

	imageN := uint(1)
	if request.N != nil && *request.N > 0 {
		imageN = *request.N
	}
	size := strings.TrimSpace(request.Size)
	if size == "" {
		size = "auto"
	}
	quality := strings.TrimSpace(request.Quality)
	if quality == "" {
		quality = "auto"
	}

	contentParts := []string{
		"媒体工坊图片请求已提交",
		fmt.Sprintf("模式 %s", workflow),
		fmt.Sprintf("大小 %s", size),
		fmt.Sprintf("清晰度 %s", quality),
		fmt.Sprintf("生成数量 %d", imageN),
	}
	if resolution := strings.TrimSpace(request.Resolution); resolution != "" {
		contentParts = append(contentParts, fmt.Sprintf("分辨率 %s", resolution))
	}
	if imageSize := strings.TrimSpace(request.ImageSize); imageSize != "" && imageSize != strings.TrimSpace(request.Resolution) {
		contentParts = append(contentParts, fmt.Sprintf("图像尺寸 %s", imageSize))
	}

	other := map[string]interface{}{
		"request_path":  path,
		"request_phase": "submitted",
		"workflow":      workflow,
		"size":          size,
		"quality":       quality,
		"n":             imageN,
	}
	if resolution := strings.TrimSpace(request.Resolution); resolution != "" {
		other["resolution"] = resolution
	}
	if imageSize := strings.TrimSpace(request.ImageSize); imageSize != "" {
		other["image_size"] = imageSize
	}
	if aspectRatio := strings.TrimSpace(request.AspectRatio); aspectRatio != "" {
		other["aspect_ratio"] = aspectRatio
	}
	if info.FinalPreConsumedQuota > 0 {
		other["reserved_quota"] = info.FinalPreConsumedQuota
	}
	if info.IsModelMapped && service.ShouldRecordModelMapping(info.OriginModelName, info.UpstreamModelName, c.GetString("public_image_model_alias")) {
		other["is_model_mapped"] = true
		other["upstream_model_name"] = info.UpstreamModelName
	}

	if model.LOG_DB == nil {
		return
	}
	other = model.BuildRequestAuditOther(c, other)
	username := c.GetString("username")
	if username == "" {
		username, _ = model.GetUsernameById(info.UserId, false)
	}
	displayModel := service.PublicImageModelDisplayName(info.OriginModelName, c.GetString("public_image_model_alias"))
	log := &model.Log{
		UserId:    info.UserId,
		Username:  username,
		CreatedAt: common.GetTimestamp(),
		Type:      model.LogTypeSystem,
		Content:   strings.Join(contentParts, "，"),
		TokenName: c.GetString("token_name"),
		ModelName: displayModel,
		Quota:     0,
		ChannelId: info.ChannelId,
		TokenId:   info.TokenId,
		UseTime:   0,
		IsStream:  false,
		Group:     info.UsingGroup,
		Ip:        model.ResolveAuditClientIP(c),
		RequestId: c.GetString(common.RequestIdKey),
		Other:     common.MapToJsonStr(other),
	}
	if err := model.LOG_DB.Create(log).Error; err != nil {
		logger.LogError(c, "failed to record playground image request log: "+err.Error())
	}
}

func hydrateNativeGeminiImageRequestFromMultipart(c *gin.Context, info *relaycommon.RelayInfo, request *dto.ImageRequest) {
	if c == nil || c.Request == nil || info == nil || request == nil || info.ApiType != constant.APITypeGemini {
		return
	}
	if !strings.Contains(c.Request.Header.Get("Content-Type"), gin.MIMEMultipartPOSTForm) {
		return
	}

	values := c.Request.PostForm
	if len(values) == 0 && c.Request.MultipartForm != nil {
		values = c.Request.MultipartForm.Value
	}
	if len(values) == 0 {
		form, err := common.ParseMultipartFormReusable(c)
		if err != nil || form == nil {
			return
		}
		values = form.Value
	}

	formValue := func(key string) string {
		if values == nil {
			return ""
		}
		return strings.TrimSpace(values.Get(key))
	}
	if value := formValue("aspect_ratio"); value != "" && strings.TrimSpace(request.AspectRatio) == "" {
		request.AspectRatio = value
	}
	if value := formValue("resolution"); value != "" && strings.TrimSpace(request.Resolution) == "" {
		request.Resolution = value
	}
	if value := formValue("image_size"); value != "" && strings.TrimSpace(request.ImageSize) == "" {
		request.ImageSize = value
	}
	if value := formValue("response_format"); value != "" && strings.TrimSpace(request.ResponseFormat) == "" {
		request.ResponseFormat = value
	}
	if value := formValue("responseFormat"); value != "" && len(request.ResponseFormatObj) == 0 {
		request.ResponseFormatObj = imageRequestFormRawMessage(value)
	}
	if value := formValue("generationConfig"); value != "" && len(request.GenerationConfig) == 0 {
		request.GenerationConfig = imageRequestFormRawMessage(value)
	}
	if value := formValue("extra_body"); value != "" && len(request.ExtraBody) == 0 {
		request.ExtraBody = imageRequestFormRawMessage(value)
	}
}

func imageRequestFormRawMessage(value string) json.RawMessage {
	value = strings.TrimSpace(value)
	if value == "" {
		return nil
	}
	raw := []byte(value)
	if json.Valid(raw) {
		return json.RawMessage(raw)
	}
	if encoded, err := common.Marshal(value); err == nil {
		return json.RawMessage(encoded)
	}
	return nil
}

func ImageHelper(c *gin.Context, info *relaycommon.RelayInfo) (newAPIError *types.NewAPIError) {
	info.InitChannelMeta(c)

	imageReq, ok := info.Request.(*dto.ImageRequest)
	if !ok {
		return types.NewErrorWithStatusCode(fmt.Errorf("invalid request type, expected dto.ImageRequest, got %T", info.Request), types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
	}

	request, err := common.DeepCopy(imageReq)
	if err != nil {
		return types.NewError(fmt.Errorf("failed to copy request to ImageRequest: %w", err), types.ErrorCodeInvalidRequest, types.ErrOptionWithSkipRetry())
	}
	if err := dto.NormalizeDiscountImage2GenerationRequest(request); err != nil {
		return types.NewErrorWithStatusCode(err, types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
	}

	err = helper.ModelMappedHelper(c, info, request)
	if err != nil {
		return types.NewError(err, types.ErrorCodeChannelModelMappedError, types.ErrOptionWithSkipRetry())
	}
	if dto.IsNanoBanana3SpecialModel(info.OriginModelName) {
		// The transport uses the upstream ID; option checks use the public product.
		request.Model = info.OriginModelName
	}
	if dto.IsQunaImageModel(info.OriginModelName) {
		return relayQunaImage(c, info, request)
	}
	if info.OriginModelName == dto.Seedream55Model {
		return relaySeedream55Image(c, info, request)
	}
	if info.OriginModelName == dto.Flux31Model {
		return relayFlux31Image(c, info, request)
	}
	useGeminiAdaptorForNativeImageModel(info)
	if dto.IsNanoBanana3Model(info.OriginModelName) {
		// The vendor does not expose an idempotency key for image submission.
		// An ambiguous response must not cause the media worker to submit again.
		c.Header("X-AIPHUI-Retryable", "false")
		if err := helper.HydrateNanoBanana3Multipart(c, request); err != nil {
			return types.NewErrorWithStatusCode(err, types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
		}
	} else {
		hydrateNativeGeminiImageRequestFromMultipart(c, info, request)
	}

	adaptor := GetAdaptor(info.ApiType)
	if adaptor == nil {
		return types.NewError(fmt.Errorf("invalid api type: %d", info.ApiType), types.ErrorCodeInvalidApiType, types.ErrOptionWithSkipRetry())
	}
	adaptor.Init(info)

	var requestBody io.Reader
	var banana3Request *dto.GeminiChatRequest

	if !dto.IsNanoBanana3Model(info.OriginModelName) && (model_setting.GetGlobalSettings().PassThroughRequestEnabled || info.ChannelSetting.PassThroughBodyEnabled) {
		storage, err := common.GetBodyStorage(c)
		if err != nil {
			return types.NewErrorWithStatusCode(err, types.ErrorCodeReadRequestBodyFailed, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
		}
		requestBody = common.ReaderOnly(storage)
	} else {
		convertedRequest, err := adaptor.ConvertImageRequest(c, info, *request)
		if err != nil {
			return types.NewError(err, types.ErrorCodeConvertRequestFailed)
		}
		relaycommon.AppendRequestConversionFromRequest(info, convertedRequest)
		if strings.EqualFold(info.OriginModelName, dto.NanoBanana3Model) &&
			info.RelayMode == relayconstant.RelayModeImagesEdits {
			banana3Request, _ = convertedRequest.(*dto.GeminiChatRequest)
		}

		switch convertedRequest.(type) {
		case *bytes.Buffer:
			requestBody = convertedRequest.(io.Reader)
		default:
			jsonData, err := common.Marshal(convertedRequest)
			if err != nil {
				return types.NewError(err, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
			}

			// apply param override
			if len(info.ParamOverride) > 0 && !dto.IsNanoBanana3Model(info.OriginModelName) {
				jsonData, err = relaycommon.ApplyParamOverrideWithRelayInfo(jsonData, info)
				if err != nil {
					return newAPIErrorFromParamOverride(err)
				}
			}
			jsonData, err = sanitizeGeek2APIImage2OutboundBody(info, jsonData)
			if err != nil {
				return types.NewError(err, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
			}

			if !dto.IsNanoBanana3Model(info.OriginModelName) {
				logger.LogDebug(c, "image request body: %s", jsonData)
			}
			body, size, closer, err := relaycommon.NewOutboundJSONBody(jsonData)
			if err != nil {
				return types.NewError(err, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
			}
			defer closer.Close()
			jsonData = nil
			info.UpstreamRequestBodySize = size
			requestBody = body
		}
	}

	recordPlaygroundImageRequestLog(c, info, request)

	statusCodeMappingStr := c.GetString("status_code_mapping")

	resp, err := adaptor.DoRequest(c, info, requestBody)
	if err != nil {
		return types.NewOpenAIError(err, types.ErrorCodeDoRequestFailed, http.StatusInternalServerError)
	}
	var httpResp *http.Response
	if resp != nil {
		httpResp = resp.(*http.Response)
		info.IsStream = info.IsStream || strings.HasPrefix(httpResp.Header.Get("Content-Type"), "text/event-stream")
		if httpResp.StatusCode != http.StatusOK {
			if httpResp.StatusCode == http.StatusCreated && info.ApiType == constant.APITypeReplicate {
				// replicate channel returns 201 Created when using Prefer: wait, treat it as success.
				httpResp.StatusCode = http.StatusOK
			} else {
				newAPIError = service.RelayErrorHandler(c.Request.Context(), httpResp, false)
				if retryBody := nanoBanana3EditCompatibilityBody(banana3Request, newAPIError); retryBody != nil {
					body, size, closer, err := relaycommon.NewOutboundJSONBody(retryBody)
					if err != nil {
						return types.NewError(err, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
					}
					defer closer.Close()
					info.UpstreamRequestBodySize = size
					retryResponse, err := adaptor.DoRequest(c, info, body)
					if err != nil {
						return types.NewOpenAIError(err, types.ErrorCodeDoRequestFailed, http.StatusBadGateway, types.ErrOptionWithSkipRetry())
					}
					httpResp, _ = retryResponse.(*http.Response)
					if httpResp == nil {
						return types.NewOpenAIError(fmt.Errorf("Nano Banana 3 图片服务未响应"), types.ErrorCodeBadResponseBody, http.StatusBadGateway, types.ErrOptionWithSkipRetry())
					}
					if httpResp.StatusCode == http.StatusOK {
						newAPIError = nil
					} else {
						newAPIError = service.RelayErrorHandler(c.Request.Context(), httpResp, false)
					}
				}
				if newAPIError != nil {
					service.ResetStatusCode(newAPIError, statusCodeMappingStr)
					return newAPIError
				}
			}
		}
	}

	usage, newAPIError := adaptor.DoResponse(c, httpResp, info)
	if newAPIError != nil {
		// reset status code 重置状态码
		service.ResetStatusCode(newAPIError, statusCodeMappingStr)
		return newAPIError
	}

	imageN := uint(1)
	if request.N != nil {
		imageN = *request.N
	}

	// n is handled via OtherRatio so it is applied exactly once in quota
	// calculation (both price-based and ratio-based paths).
	// Adaptors may have already set a more accurate count from the
	// upstream response; only set the default when they haven't.
	if info.PriceData.UsePrice { // only price model use N ratio
		if !info.PriceData.HasOtherRatio("n") {
			info.PriceData.AddOtherRatio("n", float64(imageN))
		}
	}

	if usage.(*dto.Usage).TotalTokens == 0 {
		usage.(*dto.Usage).TotalTokens = 1
	}
	if usage.(*dto.Usage).PromptTokens == 0 {
		usage.(*dto.Usage).PromptTokens = 1
	}

	if callback, ok := c.Get(PlaygroundImageResponseCaptureKey); ok {
		if capture, ok := callback.(func(*dto.ImageRequest, *dto.Usage)); ok {
			capture(request, usage.(*dto.Usage))
		}
	}

	quality := request.Quality
	if quality == "" {
		quality = "standard"
	}

	var logContent []string

	if len(request.Size) > 0 {
		logContent = append(logContent, fmt.Sprintf("大小 %s", request.Size))
	}
	if len(quality) > 0 {
		logContent = append(logContent, fmt.Sprintf("品质 %s", quality))
	}
	if imageN > 0 {
		logContent = append(logContent, fmt.Sprintf("生成数量 %d", imageN))
	}

	settlementErr := service.PostTextConsumeQuota(c, info, usage.(*dto.Usage), logContent)
	if settlementErr != nil && dto.IsNanoBanana3Model(info.OriginModelName) {
		return types.NewError(settlementErr, types.ErrorCodeUpdateDataError, types.ErrOptionWithSkipRetry())
	}
	return nil
}

// Only retry an explicit rejection of the optional output-format field.
func nanoBanana3EditCompatibilityBody(request *dto.GeminiChatRequest, upstreamErr *types.NewAPIError) []byte {
	if request == nil || upstreamErr == nil || upstreamErr.StatusCode != http.StatusBadRequest ||
		!strings.Contains(strings.ToLower(upstreamErr.Error()), "unsupported imageconfig field: imageoutputoptions") {
		return nil
	}
	var config dto.NanoBanana3ImageConfig
	if common.Unmarshal(request.GenerationConfig.ImageConfig, &config) != nil || config.ImageOutputOptions == nil {
		return nil
	}
	config.ImageOutputOptions = nil
	raw, err := common.Marshal(config)
	if err != nil {
		return nil
	}
	retry := *request
	retry.GenerationConfig.ImageConfig = raw
	body, err := common.Marshal(&retry)
	if err != nil {
		return nil
	}
	return body
}

func useGeminiAdaptorForNativeImageModel(info *relaycommon.RelayInfo) {
	if info == nil || info.ChannelMeta == nil {
		return
	}
	if info.RelayMode != relayconstant.RelayModeImagesGenerations &&
		info.RelayMode != relayconstant.RelayModeImagesEdits {
		return
	}
	if !isNativeGeminiImageModel(info.UpstreamModelName) {
		return
	}
	info.ApiType = constant.APITypeGemini
	info.ChannelBaseUrl = normalizeGeminiImageBaseURL(info.ChannelBaseUrl)
}

func isNativeGeminiImageModel(modelName string) bool {
	modelName = strings.TrimSpace(modelName)
	if modelName == "" {
		return false
	}
	if model_setting.IsGeminiModelSupportImagine(modelName) {
		return true
	}
	lowerName := strings.ToLower(modelName)
	return (strings.HasPrefix(lowerName, "gemini-") && strings.Contains(lowerName, "image-preview")) ||
		lowerName == "gemini-3.1-flash-image" ||
		lowerName == "gemini-3-pro-image" ||
		dto.IsNanoBanana3Model(lowerName) ||
		strings.HasPrefix(lowerName, "nano-banana-")
}

func normalizeGeminiImageBaseURL(baseURL string) string {
	baseURL = strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if strings.HasSuffix(baseURL, "/v1") {
		baseURL = strings.TrimSuffix(baseURL, "/v1")
	}
	return baseURL
}
