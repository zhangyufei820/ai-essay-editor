package gemini

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	appconstant "github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/relay/channel"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/service/relayconvert"
	"github.com/QuantumNous/new-api/setting/model_setting"
	"github.com/QuantumNous/new-api/setting/reasoning"
	"github.com/QuantumNous/new-api/types"

	"github.com/gin-gonic/gin"
	"github.com/samber/lo"
)

type Adaptor struct {
}

const openAIChatGeminiImageMaxResponseBytes = 64 * 1024 * 1024

const (
	managedGeminiAsyncImagePrimaryChannelID = 18
	managedGeminiAsyncImageModel            = "gemini-3-pro-image-preview"
	managedGeminiAsyncImageMaxResponseBytes = 1024 * 1024
)

var managedGeminiAsyncImagePollInterval = 2 * time.Second

type managedGeminiAsyncImageRequest struct {
	Model      string `json:"model"`
	Prompt     string `json:"prompt"`
	Size       string `json:"size"`
	Resolution string `json:"resolution"`
	N          uint   `json:"n"`
}

type managedGeminiAsyncImageTask struct {
	ID     string `json:"id"`
	Status string `json:"status"`
	Data   []struct {
		URL string `json:"url"`
	} `json:"data"`
}

type openAIChatGeminiImageRequest struct {
	Model     string                         `json:"model"`
	Messages  []openAIChatGeminiImageMessage `json:"messages"`
	Stream    bool                           `json:"stream"`
	ExtraBody map[string]interface{}         `json:"extra_body,omitempty"`
}

type openAIChatGeminiImageMessage struct {
	Role    string      `json:"role"`
	Content interface{} `json:"content"`
}

type openAIChatGeminiImageContentPart struct {
	Type     string                          `json:"type"`
	Text     string                          `json:"text,omitempty"`
	ImageURL *openAIChatGeminiImageURLSource `json:"image_url,omitempty"`
}

type openAIChatGeminiImageURLSource struct {
	URL string `json:"url"`
}

type openAIChatGeminiImageResponse struct {
	Choices []struct {
		Message struct {
			Content json.RawMessage `json:"content"`
		} `json:"message"`
	} `json:"choices"`
	Usage dto.Usage `json:"usage"`
}

func (a *Adaptor) ConvertGeminiRequest(c *gin.Context, info *relaycommon.RelayInfo, request *dto.GeminiChatRequest) (any, error) {
	if dto.IsNanoBanana3Model(info.UpstreamModelName) {
		return request, nil
	}
	if len(request.Contents) > 0 {
		for i, content := range request.Contents {
			if i == 0 {
				if request.Contents[0].Role == "" {
					request.Contents[0].Role = "user"
				}
			}
			for _, part := range content.Parts {
				if part.FileData != nil {
					if part.FileData.MimeType == "" && strings.Contains(part.FileData.FileUri, "www.youtube.com") {
						part.FileData.MimeType = "video/webm"
					}
				}
			}
		}
	}
	return request, nil
}

func (a *Adaptor) ConvertClaudeRequest(c *gin.Context, info *relaycommon.RelayInfo, req *dto.ClaudeRequest) (any, error) {
	result, err := relayconvert.ConvertRequest(c, info, types.RelayFormatGemini, req)
	if err != nil {
		return nil, err
	}
	geminiRequest, ok := result.Value.(*dto.GeminiChatRequest)
	if !ok {
		return nil, fmt.Errorf("expected Gemini generateContent request, got %T", result.Value)
	}
	return geminiRequest, nil
}

func (a *Adaptor) ConvertAudioRequest(c *gin.Context, info *relaycommon.RelayInfo, request dto.AudioRequest) (io.Reader, error) {
	//TODO implement me
	return nil, errors.New("not implemented")
}

func (a *Adaptor) ConvertImageRequest(c *gin.Context, info *relaycommon.RelayInfo, request dto.ImageRequest) (any, error) {
	if strings.HasPrefix(info.UpstreamModelName, "imagen") {
		return convertImagenImageRequest(request), nil
	}

	if !isGeminiNativeImageModel(info.UpstreamModelName) {
		return nil, errors.New("not supported model for image generation, only imagen and approved Gemini image models are supported")
	}
	if usesManagedGeminiAsyncImagePrimary(info) {
		return convertManagedGeminiAsyncImageRequest(request)
	}

	if usesOpenAIChatGeminiImageBridge(info) {
		return convertOpenAIChatGeminiImageRequest(c, info, request)
	}

	if dto.IsNanoBanana3Model(info.UpstreamModelName) {
		return convertNanoBanana3ImageRequest(c, request)
	}

	return convertGeminiImagePreviewRequest(c, request)
}

func usesManagedGeminiAsyncImagePrimary(info *relaycommon.RelayInfo) bool {
	return info != nil &&
		info.ChannelId == managedGeminiAsyncImagePrimaryChannelID &&
		info.RelayMode == constant.RelayModeImagesGenerations &&
		strings.EqualFold(strings.TrimSpace(info.UpstreamModelName), managedGeminiAsyncImageModel)
}

func convertManagedGeminiAsyncImageRequest(request dto.ImageRequest) (*managedGeminiAsyncImageRequest, error) {
	prompt := strings.TrimSpace(request.Prompt)
	if prompt == "" {
		return nil, errors.New("prompt is required")
	}

	resolution := geminiImagePreviewImageSize(request)
	if resolution == "" {
		resolution = "4K"
	}
	if resolution != "4K" {
		return nil, errors.New("managed Gemini async image primary supports 4K generation only")
	}

	size := geminiImagePreviewAspectRatio(request)
	if size == "" {
		size = "1:1"
	}

	n := uint(1)
	if request.N != nil {
		n = *request.N
	}
	if n == 0 {
		return nil, errors.New("n must be at least 1")
	}

	return &managedGeminiAsyncImageRequest{
		Model:      managedGeminiAsyncImageModel,
		Prompt:     prompt,
		Size:       size,
		Resolution: resolution,
		N:          n,
	}, nil
}

func convertOpenAIChatGeminiImageRequest(c *gin.Context, info *relaycommon.RelayInfo, request dto.ImageRequest) (*openAIChatGeminiImageRequest, error) {
	if request.N != nil && *request.N > 1 {
		return nil, errors.New("OpenAI-compatible Gemini image generation supports one image per request")
	}

	prompt := strings.TrimSpace(request.Prompt)
	imageParts, err := geminiImagePreviewParts(c, request)
	if err != nil {
		return nil, err
	}

	var content interface{}
	if len(imageParts) == 0 {
		if prompt == "" {
			return nil, errors.New("prompt or image is required")
		}
		content = prompt
	} else {
		parts := make([]openAIChatGeminiImageContentPart, 0, len(imageParts)+1)
		if prompt != "" {
			parts = append(parts, openAIChatGeminiImageContentPart{Type: "text", Text: prompt})
		}
		for _, imagePart := range imageParts {
			if imagePart.InlineData == nil || strings.TrimSpace(imagePart.InlineData.Data) == "" {
				continue
			}
			parts = append(parts, openAIChatGeminiImageContentPart{
				Type: "image_url",
				ImageURL: &openAIChatGeminiImageURLSource{
					URL: "data:" + imagePart.InlineData.MimeType + ";base64," + imagePart.InlineData.Data,
				},
			})
		}
		if len(parts) == 0 {
			return nil, errors.New("prompt or image is required")
		}
		content = parts
	}

	imageConfig := make(map[string]interface{})
	if aspectRatio := geminiImagePreviewAspectRatio(request); aspectRatio != "" {
		imageConfig["aspect_ratio"] = aspectRatio
	}
	if imageSize := geminiImagePreviewImageSize(request); imageSize != "" {
		imageConfig["image_size"] = imageSize
	}
	extraBody := make(map[string]interface{})
	if len(imageConfig) > 0 {
		extraBody["google"] = map[string]interface{}{"image_config": imageConfig}
	}

	return &openAIChatGeminiImageRequest{
		Model: info.UpstreamModelName,
		Messages: []openAIChatGeminiImageMessage{
			{Role: "user", Content: content},
		},
		Stream:    false,
		ExtraBody: extraBody,
	}, nil
}

func convertImagenImageRequest(request dto.ImageRequest) dto.GeminiImageRequest {
	// convert size to aspect ratio but allow user to specify aspect ratio
	aspectRatio := "1:1" // default aspect ratio
	size := strings.TrimSpace(request.Size)
	if size != "" {
		if strings.Contains(size, ":") {
			aspectRatio = size
		} else {
			switch size {
			case "256x256", "512x512", "1024x1024":
				aspectRatio = "1:1"
			case "1536x1024":
				aspectRatio = "3:2"
			case "1024x1536":
				aspectRatio = "2:3"
			case "1024x1792":
				aspectRatio = "9:16"
			case "1792x1024":
				aspectRatio = "16:9"
			}
		}
	}

	// build gemini imagen request
	geminiRequest := dto.GeminiImageRequest{
		Instances: []dto.GeminiImageInstance{
			{
				Prompt: request.Prompt,
			},
		},
		Parameters: dto.GeminiImageParameters{
			SampleCount:      int(lo.FromPtrOr(request.N, uint(1))),
			AspectRatio:      aspectRatio,
			PersonGeneration: "allow_adult", // default allow adult
		},
	}

	// Set imageSize when quality parameter is specified
	// Map quality parameter to imageSize (only supported by Standard and Ultra models)
	// quality values: auto, high, medium, low (for gpt-image-1), hd, standard (for dall-e-3)
	// imageSize values: 1K (default), 2K
	// https://ai.google.dev/gemini-api/docs/imagen
	// https://platform.openai.com/docs/api-reference/images/create
	if request.Quality != "" {
		imageSize := "1K" // default
		switch request.Quality {
		case "hd", "high":
			imageSize = "2K"
		case "2K":
			imageSize = "2K"
		case "standard", "medium", "low", "auto", "1K":
			imageSize = "1K"
		default:
			// unknown quality value, default to 1K
			imageSize = "1K"
		}
		geminiRequest.Parameters.ImageSize = imageSize
	}

	return geminiRequest
}

func convertGeminiImagePreviewRequest(c *gin.Context, request dto.ImageRequest) (*dto.GeminiChatRequest, error) {
	parts := make([]dto.GeminiPart, 0, 2)
	if prompt := strings.TrimSpace(request.Prompt); prompt != "" {
		parts = append(parts, dto.GeminiPart{Text: prompt})
	}

	imageParts, err := geminiImagePreviewParts(c, request)
	if err != nil {
		return nil, err
	}
	parts = append(parts, imageParts...)
	if len(parts) == 0 {
		return nil, errors.New("prompt or image is required")
	}

	geminiRequest := &dto.GeminiChatRequest{
		Contents: []dto.GeminiChatContent{
			{
				Role:  "user",
				Parts: parts,
			},
		},
		GenerationConfig: dto.GeminiChatGenerationConfig{
			ResponseModalities: []string{"TEXT", "IMAGE"},
		},
	}
	if request.N != nil && *request.N > 1 {
		count := int(*request.N)
		geminiRequest.GenerationConfig.CandidateCount = &count
	}
	if imageConfig, err := geminiImagePreviewConfig(request); err != nil {
		return nil, err
	} else if len(imageConfig) > 0 {
		geminiRequest.GenerationConfig.ImageConfig = imageConfig
	}

	safetySettings := make([]dto.GeminiChatSafetySettings, 0, len(SafetySettingList))
	for _, category := range SafetySettingList {
		safetySettings = append(safetySettings, dto.GeminiChatSafetySettings{
			Category:  category,
			Threshold: model_setting.GetGeminiSafetySetting(category),
		})
	}
	geminiRequest.SafetySettings = safetySettings

	return geminiRequest, nil
}

func geminiImagePreviewParts(c *gin.Context, request dto.ImageRequest) ([]dto.GeminiPart, error) {
	parts := make([]dto.GeminiPart, 0)

	var err error
	parts, err = appendGeminiImagePreviewRawParts(c, parts, request.Image)
	if err != nil {
		return nil, err
	}
	parts, err = appendGeminiImagePreviewRawParts(c, parts, request.Images)
	if err != nil {
		return nil, err
	}

	if c == nil || c.Request == nil || !strings.Contains(c.Request.Header.Get("Content-Type"), gin.MIMEMultipartPOSTForm) {
		return parts, nil
	}

	form, err := common.ParseMultipartFormReusable(c)
	if err != nil {
		return nil, err
	}
	defer form.RemoveAll()

	for _, key := range []string{"image", "image[]", "images", "images[]"} {
		for _, fileHeader := range form.File[key] {
			part, err := geminiImagePreviewPartFromMultipart(fileHeader)
			if err != nil {
				return nil, err
			}
			parts = append(parts, part)
		}
		for _, value := range form.Value[key] {
			if strings.TrimSpace(value) == "" {
				continue
			}
			part, err := geminiImagePreviewPartFromSource(c, value)
			if err != nil {
				return nil, err
			}
			parts = append(parts, part)
		}
	}

	return parts, nil
}

func appendGeminiImagePreviewRawParts(c *gin.Context, parts []dto.GeminiPart, raw []byte) ([]dto.GeminiPart, error) {
	if len(raw) == 0 {
		return parts, nil
	}

	var single string
	if err := common.Unmarshal(raw, &single); err == nil && strings.TrimSpace(single) != "" {
		part, err := geminiImagePreviewPartFromSource(c, single)
		if err != nil {
			return nil, err
		}
		return append(parts, part), nil
	}

	var values []string
	if err := common.Unmarshal(raw, &values); err != nil {
		return parts, nil
	}
	for _, value := range values {
		if strings.TrimSpace(value) == "" {
			continue
		}
		part, err := geminiImagePreviewPartFromSource(c, value)
		if err != nil {
			return nil, err
		}
		parts = append(parts, part)
	}
	return parts, nil
}

func geminiImagePreviewPartFromMultipart(fileHeader *multipart.FileHeader) (dto.GeminiPart, error) {
	file, err := fileHeader.Open()
	if err != nil {
		return dto.GeminiPart{}, err
	}
	defer file.Close()

	data, err := io.ReadAll(file)
	if err != nil {
		return dto.GeminiPart{}, err
	}
	if len(data) == 0 {
		return dto.GeminiPart{}, errors.New("image file is empty")
	}

	mimeType := strings.ToLower(strings.TrimSpace(fileHeader.Header.Get("Content-Type")))
	if mimeType == "" || mimeType == "application/octet-stream" {
		mimeType = strings.ToLower(http.DetectContentType(data))
	}
	if !geminiSupportedMimeTypes[mimeType] {
		return dto.GeminiPart{}, fmt.Errorf("mime type is not supported by Gemini: '%s'", mimeType)
	}

	return dto.GeminiPart{
		InlineData: &dto.GeminiInlineData{
			MimeType: mimeType,
			Data:     base64.StdEncoding.EncodeToString(data),
		},
	}, nil
}

func geminiImagePreviewPartFromSource(c *gin.Context, value string) (dto.GeminiPart, error) {
	base64Data, mimeType, err := service.GetBase64Data(c, types.NewFileSourceFromData(value, ""), "formatting image for Gemini image request")
	if err != nil {
		return dto.GeminiPart{}, err
	}
	mimeType = strings.ToLower(strings.TrimSpace(mimeType))
	if !geminiSupportedMimeTypes[mimeType] {
		return dto.GeminiPart{}, fmt.Errorf("mime type is not supported by Gemini: '%s'", mimeType)
	}
	return dto.GeminiPart{
		InlineData: &dto.GeminiInlineData{
			MimeType: mimeType,
			Data:     base64Data,
		},
	}, nil
}

func geminiImagePreviewConfig(request dto.ImageRequest) ([]byte, error) {
	imageConfig := make(map[string]interface{})
	if aspectRatio := geminiImagePreviewAspectRatio(request); aspectRatio != "" {
		imageConfig["aspectRatio"] = aspectRatio
	}
	if imageSize := geminiImagePreviewImageSize(request); imageSize != "" {
		imageConfig["imageSize"] = imageSize
	}
	if len(imageConfig) == 0 {
		return nil, nil
	}
	return common.Marshal(imageConfig)
}

func geminiImagePreviewAspectRatio(request dto.ImageRequest) string {
	if aspectRatio := strings.TrimSpace(request.AspectRatio); aspectRatio != "" && aspectRatio != "auto" {
		return aspectRatio
	}
	size := strings.TrimSpace(request.Size)
	if strings.Contains(size, ":") {
		return size
	}
	switch size {
	case "256x256", "512x512", "1024x1024", "2048x2048":
		return "1:1"
	case "1536x1024":
		return "3:2"
	case "1024x1536":
		return "2:3"
	case "1024x1792":
		return "9:16"
	case "1792x1024":
		return "16:9"
	}
	return ""
}

func geminiImagePreviewImageSize(request dto.ImageRequest) string {
	for _, value := range []string{
		request.ImageSize,
		request.Resolution,
		geminiImagePreviewNestedString(request.ExtraBody, []string{"google", "image_config", "image_size"}),
		geminiImagePreviewNestedString(request.GenerationConfig, []string{"imageConfig", "imageSize"}),
		geminiImagePreviewNestedString(request.GenerationConfig, []string{"responseFormat", "image", "imageSize"}),
		geminiImagePreviewNestedString(request.ResponseFormatObj, []string{"image", "imageSize"}),
	} {
		normalized := strings.ToUpper(strings.TrimSpace(value))
		if normalized != "" && normalized != "AUTO" {
			return normalized
		}
	}

	size := strings.ToLower(strings.TrimSpace(request.Size))
	switch {
	case strings.Contains(size, "4096") || strings.Contains(size, "3840") || strings.Contains(size, "3808"):
		return "4K"
	case strings.Contains(size, "2048") || strings.Contains(size, "2160"):
		return "2K"
	case strings.Contains(size, "1024"):
		return "1K"
	}
	return ""
}

func geminiImagePreviewNestedString(raw []byte, path []string) string {
	if len(raw) == 0 || len(path) == 0 {
		return ""
	}
	var payload map[string]interface{}
	if err := common.Unmarshal(raw, &payload); err != nil {
		return ""
	}
	var current interface{} = payload
	for _, key := range path {
		nested, ok := current.(map[string]interface{})
		if !ok {
			return ""
		}
		current = nested[key]
	}
	value, ok := current.(string)
	if !ok {
		return ""
	}
	return strings.TrimSpace(value)
}

func (a *Adaptor) Init(info *relaycommon.RelayInfo) {

}

func (a *Adaptor) GetRequestURL(info *relaycommon.RelayInfo) (string, error) {
	if dto.IsNanoBanana3SpecialModel(info.OriginModelName) {
		return dto.NanoBanana3SpecialBaseURL + "/v1beta/models/" + dto.NanoBanana3Model + ":generateContent", nil
	}

	if usesManagedGeminiAsyncImagePrimary(info) {
		return strings.TrimRight(info.ChannelBaseUrl, "/") + "/v1/images/generations/async", nil
	}
	if usesOpenAIChatGeminiImageBridge(info) {
		return strings.TrimRight(info.ChannelBaseUrl, "/") + "/v1/chat/completions", nil
	}

	if model_setting.GetGeminiSettings().ThinkingAdapterEnabled &&
		!model_setting.ShouldPreserveThinkingSuffix(info.OriginModelName) {
		// 新增逻辑：处理 -thinking-<budget> 格式
		if strings.Contains(info.UpstreamModelName, "-thinking-") {
			parts := strings.Split(info.UpstreamModelName, "-thinking-")
			info.UpstreamModelName = parts[0]
		} else if strings.HasSuffix(info.UpstreamModelName, "-thinking") { // 旧的适配
			info.UpstreamModelName = strings.TrimSuffix(info.UpstreamModelName, "-thinking")
		} else if strings.HasSuffix(info.UpstreamModelName, "-nothinking") {
			info.UpstreamModelName = strings.TrimSuffix(info.UpstreamModelName, "-nothinking")
		} else if baseModel, level, ok := reasoning.TrimEffortSuffix(info.UpstreamModelName); ok && level != "" {
			info.UpstreamModelName = baseModel
		}
	}

	version := model_setting.GetGeminiVersionSetting(info.UpstreamModelName)

	if strings.HasPrefix(info.UpstreamModelName, "imagen") {
		return fmt.Sprintf("%s/%s/models/%s:predict", info.ChannelBaseUrl, version, info.UpstreamModelName), nil
	}

	if strings.HasPrefix(info.UpstreamModelName, "text-embedding") ||
		strings.HasPrefix(info.UpstreamModelName, "embedding") ||
		strings.HasPrefix(info.UpstreamModelName, "gemini-embedding") {
		action := "embedContent"
		if info.IsGeminiBatchEmbedding {
			action = "batchEmbedContents"
		}
		return fmt.Sprintf("%s/%s/models/%s:%s", info.ChannelBaseUrl, version, info.UpstreamModelName, action), nil
	}

	action := "generateContent"
	if info.IsStream {
		action = "streamGenerateContent?alt=sse"
		if info.RelayMode == constant.RelayModeGemini {
			info.DisablePing = true
		}
	}
	return fmt.Sprintf("%s/%s/models/%s:%s", info.ChannelBaseUrl, version, info.UpstreamModelName, action), nil
}

func (a *Adaptor) SetupRequestHeader(c *gin.Context, req *http.Header, info *relaycommon.RelayInfo) error {
	channel.SetupApiRequestHeader(info, c, req)
	if strings.HasPrefix(info.UpstreamModelName, "imagen") ||
		(isGeminiImageRelay(info) && isGeminiNativeImageModel(info.UpstreamModelName)) {
		req.Set("Content-Type", "application/json")
	}
	if info.ChannelType == appconstant.ChannelTypeOpenAI {
		req.Set("Authorization", "Bearer "+info.ApiKey)
		return nil
	}
	req.Set("x-goog-api-key", info.ApiKey)
	return nil
}

func (a *Adaptor) ConvertOpenAIRequest(c *gin.Context, info *relaycommon.RelayInfo, request *dto.GeneralOpenAIRequest) (any, error) {
	if request == nil {
		return nil, errors.New("request is nil")
	}
	result, err := relayconvert.ConvertRequest(c, info, types.RelayFormatGemini, request)
	if err != nil {
		return nil, err
	}
	if dto.IsNanoBanana3Model(info.UpstreamModelName) {
		if info.IsStream {
			return nil, errors.New("Nano Banana 3 暂不支持流式图片输出")
		}
		normalized, ok := helper.NanoBanana3PricingRequest(c, info.Request)
		if !ok {
			return nil, errors.New("Nano Banana 3 图像配置缺失")
		}
		options, err := dto.ParseNanoBanana3ImageOptions(normalized)
		if err != nil {
			return nil, err
		}
		geminiRequest, ok := result.Value.(*dto.GeminiChatRequest)
		if !ok {
			return nil, errors.New("Nano Banana 3 请求格式无效")
		}
		if err := configureNanoBanana3ImageRequest(geminiRequest, options); err != nil {
			return nil, err
		}
		return geminiRequest, nil
	}
	return result.Value, nil
}

func (a *Adaptor) ConvertRerankRequest(c *gin.Context, relayMode int, request dto.RerankRequest) (any, error) {
	return nil, nil
}

func (a *Adaptor) ConvertEmbeddingRequest(c *gin.Context, info *relaycommon.RelayInfo, request dto.EmbeddingRequest) (any, error) {
	if request.Input == nil {
		return nil, errors.New("input is required")
	}

	inputs := request.ParseInput()
	if len(inputs) == 0 {
		return nil, errors.New("input is empty")
	}
	// We always build a batch-style payload with `requests`, so ensure we call the
	// batch endpoint upstream to avoid payload/endpoint mismatches.
	info.IsGeminiBatchEmbedding = true
	// process all inputs
	geminiRequests := make([]map[string]interface{}, 0, len(inputs))
	for _, input := range inputs {
		geminiRequest := map[string]interface{}{
			"model": fmt.Sprintf("models/%s", info.UpstreamModelName),
			"content": dto.GeminiChatContent{
				Parts: []dto.GeminiPart{
					{
						Text: input,
					},
				},
			},
		}

		// set specific parameters for different models
		// https://ai.google.dev/api/embeddings?hl=zh-cn#method:-models.embedcontent
		switch info.UpstreamModelName {
		case "text-embedding-004", "gemini-embedding-exp-03-07", "gemini-embedding-001":
			// Only newer models introduced after 2024 support OutputDimensionality
			dimensions := lo.FromPtrOr(request.Dimensions, 0)
			if dimensions > 0 {
				geminiRequest["outputDimensionality"] = dimensions
			}
		}
		geminiRequests = append(geminiRequests, geminiRequest)
	}

	return map[string]interface{}{
		"requests": geminiRequests,
	}, nil
}

func (a *Adaptor) ConvertOpenAIResponsesRequest(c *gin.Context, info *relaycommon.RelayInfo, request dto.OpenAIResponsesRequest) (any, error) {
	result, err := relayconvert.ConvertRequest(c, info, types.RelayFormatGemini, &request)
	if err != nil {
		return nil, err
	}
	geminiRequest, ok := result.Value.(*dto.GeminiChatRequest)
	if !ok {
		return nil, fmt.Errorf("expected Gemini generateContent request, got %T", result.Value)
	}
	return geminiRequest, nil
}

func (a *Adaptor) DoRequest(c *gin.Context, info *relaycommon.RelayInfo, requestBody io.Reader) (any, error) {
	return channel.DoApiRequest(a, c, info, requestBody)
}

func (a *Adaptor) DoResponse(c *gin.Context, resp *http.Response, info *relaycommon.RelayInfo) (usage any, err *types.NewAPIError) {
	if usesManagedGeminiAsyncImagePrimary(info) {
		return managedGeminiAsyncImageHandler(c, info, resp)
	}
	if usesOpenAIChatGeminiImageBridge(info) {
		return openAIChatGeminiImageHandler(c, info, resp)
	}
	if info.RelayMode == constant.RelayModeResponses {
		if info.IsStream {
			return GeminiResponsesStreamHandler(c, info, resp)
		}
		return GeminiResponsesHandler(c, info, resp)
	}

	if info.RelayMode == constant.RelayModeGemini {
		if dto.IsNanoBanana3Model(info.UpstreamModelName) {
			return nanoBanana3NativeHandler(c, info, resp)
		}
		if strings.Contains(info.RequestURLPath, ":embedContent") ||
			strings.Contains(info.RequestURLPath, ":batchEmbedContents") {
			return NativeGeminiEmbeddingHandler(c, resp, info)
		}
		if info.IsStream {
			return GeminiTextGenerationStreamHandler(c, info, resp)
		} else {
			return GeminiTextGenerationHandler(c, info, resp)
		}
	}

	if strings.HasPrefix(info.UpstreamModelName, "imagen") ||
		(isGeminiImageRelay(info) && isGeminiNativeImageModel(info.UpstreamModelName)) {
		return GeminiImageHandler(c, info, resp)
	}

	// check if the model is an embedding model
	if strings.HasPrefix(info.UpstreamModelName, "text-embedding") ||
		strings.HasPrefix(info.UpstreamModelName, "embedding") ||
		strings.HasPrefix(info.UpstreamModelName, "gemini-embedding") {
		return GeminiEmbeddingHandler(c, info, resp)
	}

	if info.IsStream {
		return GeminiChatStreamHandler(c, info, resp)
	} else {
		return GeminiChatHandler(c, info, resp)
	}

}

func (a *Adaptor) GetModelList() []string {
	return ModelList
}

func (a *Adaptor) GetChannelName() string {
	return ChannelName
}

func isGeminiImageRelay(info *relaycommon.RelayInfo) bool {
	if info == nil {
		return false
	}
	return info.RelayMode == constant.RelayModeImagesGenerations ||
		info.RelayMode == constant.RelayModeImagesEdits
}

func isGeminiNativeImageModel(modelName string) bool {
	modelName = strings.TrimSpace(modelName)
	if modelName == "" {
		return false
	}
	if model_setting.IsGeminiModelSupportImagine(modelName) {
		return true
	}
	lowerName := strings.ToLower(modelName)
	return (strings.HasPrefix(lowerName, "gemini-") && strings.Contains(lowerName, "image-preview")) ||
		isOpenAIChatGeminiImageModel(lowerName) ||
		dto.IsNanoBanana3Model(lowerName) ||
		strings.HasPrefix(lowerName, "nano-banana-")
}

func isOpenAIChatGeminiImageModel(modelName string) bool {
	switch strings.ToLower(strings.TrimSpace(modelName)) {
	case "gemini-3.1-flash-image", "gemini-3-pro-image":
		return true
	default:
		return false
	}
}

func usesOpenAIChatGeminiImageBridge(info *relaycommon.RelayInfo) bool {
	return info != nil &&
		info.ChannelType == appconstant.ChannelTypeOpenAI &&
		isGeminiImageRelay(info) &&
		isOpenAIChatGeminiImageModel(info.UpstreamModelName)
}

func managedGeminiAsyncImageHandler(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response) (*dto.Usage, *types.NewAPIError) {
	if c == nil || c.Request == nil || resp == nil || resp.Body == nil {
		return nil, types.NewOpenAIError(errors.New("empty managed Gemini async image response"), types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
	}
	defer resp.Body.Close()

	submission, err := decodeManagedGeminiAsyncImageTask(resp.Body)
	if err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusBadGateway)
	}
	if strings.TrimSpace(submission.ID) == "" {
		return nil, types.NewOpenAIError(errors.New("managed Gemini async image response did not include a task id"), types.ErrorCodeBadResponseBody, http.StatusBadGateway)
	}
	return pollManagedGeminiAsyncImageTask(c, info, submission.ID)
}

func decodeManagedGeminiAsyncImageTask(body io.Reader) (*managedGeminiAsyncImageTask, error) {
	if body == nil {
		return nil, errors.New("empty managed Gemini async image task response")
	}
	limitedBody := io.LimitReader(body, managedGeminiAsyncImageMaxResponseBytes+1)
	payload, err := io.ReadAll(limitedBody)
	if err != nil {
		return nil, err
	}
	if len(payload) > managedGeminiAsyncImageMaxResponseBytes {
		return nil, errors.New("managed Gemini async image task response exceeded size limit")
	}
	var task managedGeminiAsyncImageTask
	if err := common.Unmarshal(payload, &task); err != nil {
		return nil, err
	}
	return &task, nil
}

func pollManagedGeminiAsyncImageTask(c *gin.Context, info *relaycommon.RelayInfo, taskID string) (*dto.Usage, *types.NewAPIError) {
	timeoutSeconds := common.GetEnvOrDefault("PLAYGROUND_IMAGE_RELAY_TIMEOUT_SECONDS", 95)
	if c.GetBool("playground_image_async_worker") {
		timeoutSeconds = common.GetEnvOrDefault("PLAYGROUND_IMAGE_TASK_TIMEOUT_SECONDS", 600)
	}
	if timeoutSeconds <= 0 {
		timeoutSeconds = 95
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), time.Duration(timeoutSeconds)*time.Second)
	defer cancel()

	pollURL := strings.TrimRight(info.ChannelBaseUrl, "/") + "/v1/images/tasks/" + url.PathEscape(taskID)
	for {
		task, apiErr := requestManagedGeminiAsyncImageTask(c, info, pollURL)
		if apiErr != nil {
			return nil, apiErr
		}
		switch strings.ToLower(strings.TrimSpace(task.Status)) {
		case "succeeded", "success", "completed":
			return writeManagedGeminiAsyncImageResponse(c, task)
		case "failed", "cancelled", "canceled":
			return nil, types.NewOpenAIError(errors.New("managed Gemini async image task failed"), types.ErrorCodeBadResponseBody, http.StatusBadGateway)
		case "submitted", "queued", "pending", "running", "processing", "in_progress":
		default:
			return nil, types.NewOpenAIError(errors.New("managed Gemini async image task returned an unknown status"), types.ErrorCodeBadResponseBody, http.StatusBadGateway)
		}

		select {
		case <-ctx.Done():
			return nil, types.NewOpenAIError(errors.New("managed Gemini async image task timed out"), types.ErrorCodeDoRequestFailed, http.StatusGatewayTimeout)
		case <-time.After(managedGeminiAsyncImagePollInterval):
		}
	}
}

func requestManagedGeminiAsyncImageTask(c *gin.Context, info *relaycommon.RelayInfo, pollURL string) (*managedGeminiAsyncImageTask, *types.NewAPIError) {
	resp, err := channel.DoApiRequestToURL(&Adaptor{}, c, info, http.MethodGet, pollURL, nil)
	if err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeDoRequestFailed, http.StatusBadGateway)
	}
	if resp == nil || resp.Body == nil {
		return nil, types.NewOpenAIError(errors.New("empty managed Gemini async image task poll response"), types.ErrorCodeBadResponseBody, http.StatusBadGateway)
	}
	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		apiErr := service.RelayErrorHandler(c.Request.Context(), resp, false)
		_ = resp.Body.Close()
		return nil, apiErr
	}
	defer resp.Body.Close()
	task, decodeErr := decodeManagedGeminiAsyncImageTask(resp.Body)
	if decodeErr != nil {
		return nil, types.NewOpenAIError(decodeErr, types.ErrorCodeBadResponseBody, http.StatusBadGateway)
	}
	return task, nil
}

func writeManagedGeminiAsyncImageResponse(c *gin.Context, task *managedGeminiAsyncImageTask) (*dto.Usage, *types.NewAPIError) {
	if task == nil {
		return nil, types.NewOpenAIError(errors.New("empty managed Gemini async image task"), types.ErrorCodeBadResponseBody, http.StatusBadGateway)
	}
	imageData := make([]dto.ImageData, 0, len(task.Data))
	for _, item := range task.Data {
		if imageURL := strings.TrimSpace(item.URL); imageURL != "" {
			imageData = append(imageData, dto.ImageData{Url: imageURL})
		}
	}
	if len(imageData) == 0 {
		return nil, types.NewOpenAIError(errors.New("managed Gemini async image task completed without images"), types.ErrorCodeBadResponseBody, http.StatusBadGateway)
	}
	imageResponse := dto.ImageResponse{Created: common.GetTimestamp(), Data: imageData}
	jsonResponse, err := common.Marshal(imageResponse)
	if err != nil {
		return nil, types.NewError(err, types.ErrorCodeBadResponseBody)
	}
	c.Writer.Header().Set("Content-Type", "application/json")
	c.Writer.WriteHeader(http.StatusOK)
	_, _ = c.Writer.Write(jsonResponse)
	return geminiImageUsageFromImageCount(len(imageData)), nil
}

func openAIChatGeminiImageHandler(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response) (*dto.Usage, *types.NewAPIError) {
	if resp == nil || resp.Body == nil {
		return nil, types.NewOpenAIError(errors.New("empty OpenAI-compatible Gemini image response"), types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
	}
	defer resp.Body.Close()

	limitedBody := io.LimitReader(resp.Body, openAIChatGeminiImageMaxResponseBytes+1)
	responseBody, readErr := io.ReadAll(limitedBody)
	if readErr != nil {
		return nil, types.NewOpenAIError(readErr, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
	}
	if len(responseBody) > openAIChatGeminiImageMaxResponseBytes {
		return nil, types.NewOpenAIError(errors.New("OpenAI-compatible Gemini image response exceeded size limit"), types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
	}

	var chatResponse openAIChatGeminiImageResponse
	if unmarshalErr := common.Unmarshal(responseBody, &chatResponse); unmarshalErr != nil {
		return nil, types.NewOpenAIError(unmarshalErr, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
	}

	imageData := make([]dto.ImageData, 0, len(chatResponse.Choices))
	for _, choice := range chatResponse.Choices {
		var content string
		if unmarshalErr := common.Unmarshal(choice.Message.Content, &content); unmarshalErr != nil {
			continue
		}
		for _, imageURL := range extractGeminiImageURLsFromText(content) {
			converted, ok := openAIChatGeminiImageData(imageURL)
			if ok {
				imageData = append(imageData, converted)
			}
		}
	}
	if len(imageData) == 0 {
		return nil, types.NewOpenAIError(errors.New("no images generated"), types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
	}

	imageResponse := dto.ImageResponse{Created: common.GetTimestamp(), Data: imageData}
	jsonResponse, marshalErr := common.Marshal(imageResponse)
	if marshalErr != nil {
		return nil, types.NewError(marshalErr, types.ErrorCodeBadResponseBody)
	}
	c.Writer.Header().Set("Content-Type", "application/json")
	c.Writer.WriteHeader(resp.StatusCode)
	_, _ = c.Writer.Write(jsonResponse)

	usage := chatResponse.Usage
	if usage.TotalTokens == 0 && usage.PromptTokens == 0 && usage.CompletionTokens == 0 {
		usage = *geminiImageUsageFromImageCount(len(imageData))
	} else if usage.TotalTokens == 0 {
		usage.TotalTokens = usage.PromptTokens + usage.CompletionTokens
	}
	return &usage, nil
}

func openAIChatGeminiImageData(rawURL string) (dto.ImageData, bool) {
	rawURL = strings.TrimSpace(rawURL)
	lowerURL := strings.ToLower(rawURL)
	if !strings.HasPrefix(lowerURL, "data:image/") {
		if isGeminiImageResultURL(rawURL) {
			return dto.ImageData{Url: rawURL}, true
		}
		return dto.ImageData{}, false
	}
	comma := strings.Index(rawURL, ",")
	if comma <= 0 || !strings.Contains(strings.ToLower(rawURL[:comma]), ";base64") {
		return dto.ImageData{}, false
	}
	encoded := strings.TrimSpace(rawURL[comma+1:])
	if encoded == "" {
		return dto.ImageData{}, false
	}
	if _, err := io.Copy(io.Discard, base64.NewDecoder(base64.StdEncoding, strings.NewReader(encoded))); err != nil {
		return dto.ImageData{}, false
	}
	return dto.ImageData{B64Json: encoded}, true
}
