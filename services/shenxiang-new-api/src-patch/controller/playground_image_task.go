package controller

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"mime"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	relaypkg "github.com/QuantumNous/new-api/relay"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/types"

	"github.com/bytedance/gopkg/util/gopool"
	"github.com/gin-gonic/gin"
)

const (
	playgroundImageAsyncBillingCaptureKey = "playground_image_billing_capture"
	playgroundImageTaskResultCaptureKey   = "playground_image_task_result_capture"

	playgroundImageTaskDefaultRetryTimes   = 2
	playgroundImageTaskMaxRetryTimes       = 5
	playgroundImageTaskRetryBaseSeconds    = 20
	playgroundImageTaskRetryMaxSeconds     = 120
	playgroundImageTaskDeadlineSeconds     = 15 * 60
	playgroundImageTaskMinDeadlineSeconds  = 60
	playgroundImageTaskWatchdogSeconds     = 15
	playgroundImageTaskInitialGraceSeconds = 30
)

// playgroundImageWorkerSem caps the number of concurrent async image workers
// to prevent goroutine exhaustion under high load.
var playgroundImageWorkerSem = make(chan struct{}, 500)

type playgroundImageTaskReconcileAction int

const (
	playgroundImageTaskReconcileIgnore playgroundImageTaskReconcileAction = iota
	playgroundImageTaskReconcileResume
	playgroundImageTaskReconcileExpire
)

type playgroundImageTaskReconcileStats struct {
	Scanned int
	Resumed int
	Expired int
}

func FailInterruptedPlaygroundImageTasksOnStartup() {
	if model.DB == nil {
		return
	}
	var tasks []*model.Task
	err := model.DB.
		Where("platform = ?", constant.TaskPlatformPlaygroundImage).
		Where("action IN ?", []string{constant.TaskActionImageGenerate, constant.TaskActionImageEdit}).
		Where("status NOT IN ?", []model.TaskStatus{model.TaskStatusFailure, model.TaskStatusSuccess, model.TaskStatusUnknown}).
		Order("id").
		Limit(200).
		Find(&tasks).Error
	if err != nil {
		common.SysError("failed to load interrupted playground image tasks: " + err.Error())
		return
	}
	if len(tasks) == 0 {
		return
	}
	recovered := 0
	failed := 0
	for _, task := range tasks {
		if recoverInterruptedPlaygroundImageTaskOnStartup(task) {
			recovered++
			continue
		}
		markPlaygroundImageTaskFailure(task, "图像任务因服务重启中断，请重新提交。")
		failed++
	}
	common.SysLog(fmt.Sprintf("handled %d interrupted playground image tasks on startup (recovered=%d, failed=%d)", len(tasks), recovered, failed))
}

func StartPlaygroundImageTaskWatchdog() {
	if model.DB == nil {
		return
	}
	interval := playgroundImageTaskWatchdogInterval()
	gopool.Go(func() {
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for now := range ticker.C {
			retrySeedreamResultDelivery(now)
			stats := reconcilePlaygroundImageTasksOnceAt(now, func(task *model.Task) {
				userID := task.UserId
				taskID := task.TaskID
				group := task.Group
				var payload playgroundImageTaskPayload
				_ = task.GetData(&payload)
				gopool.Go(func() {
					runPlaygroundImageTask(taskID, userID, "", 0, group, group, payload.TokenName)
				})
			})
			if stats.Resumed > 0 || stats.Expired > 0 {
				common.SysLog(fmt.Sprintf(
					"reconciled playground image tasks (scanned=%d, resumed=%d, expired=%d)",
					stats.Scanned,
					stats.Resumed,
					stats.Expired,
				))
			}
		}
	})
}

func retrySeedreamResultDelivery(now time.Time) {
	var tasks []model.Task
	modelName := "JSON_UNQUOTE(JSON_EXTRACT(properties, '$.origin_model_name'))"
	switch common.MainDatabaseType() {
	case common.DatabaseTypeSQLite:
		modelName = "JSON_EXTRACT(properties, '$.origin_model_name')"
	case common.DatabaseTypePostgreSQL:
		modelName = "properties->>'origin_model_name'"
	}
	err := model.DB.Where("platform = ? AND status = ? AND quota > 0 AND updated_at < ?",
		constant.TaskPlatformPlaygroundImage, model.TaskStatusInProgress, now.Add(-time.Minute).Unix()).
		Where(modelName+" IN ?", []string{dto.Seedream55Model, dto.QunaImage25Model, dto.QunaImage26Model}).
		Order("updated_at, id").Limit(10).Find(&tasks).Error
	if err != nil {
		common.SysError("failed to find interrupted image deliveries: " + err.Error())
		return
	}
	for i := range tasks {
		task := &tasks[i]
		var payload playgroundImageTaskPayload
		if task.GetData(&payload) != nil || !service.UsesDeliveryBasedImageBilling(payload.Model) ||
			payload.RequestFile == "" {
			continue
		}
		raw, err := os.ReadFile(payload.RequestFile + ".outputs")
		var response dto.ImageResponse
		if payload.ActualQuota > 0 && err == nil && json.Unmarshal(raw, &response) == nil && len(response.Data) > 0 {
			gopool.Go(func() { finishSeedreamImageTask(task, &response, http.StatusOK, payload.ActualQuota) })
		} else if payload.DeadlineAt > 0 && now.Unix() > payload.DeadlineAt+int64(15*time.Minute/time.Second) {
			if dto.IsQunaImageModel(payload.Model) {
				markPlaygroundImageTaskFailure(task, "图片结果未能交付，请重新提交。")
			} else {
				markSeedreamImageTaskPending(task)
			}
		}
	}
}

func reconcilePlaygroundImageTasksOnceAt(now time.Time, schedule func(task *model.Task)) playgroundImageTaskReconcileStats {
	stats := playgroundImageTaskReconcileStats{}
	if model.DB == nil || schedule == nil {
		return stats
	}
	var tasks []*model.Task
	err := model.DB.
		Where("platform = ?", constant.TaskPlatformPlaygroundImage).
		Where("action IN ?", []string{constant.TaskActionImageGenerate, constant.TaskActionImageEdit}).
		Where("status = ?", string(model.TaskStatusSubmitted)).
		Order("id").
		Limit(200).
		Find(&tasks).Error
	if err != nil {
		common.SysError("failed to reconcile playground image tasks: " + err.Error())
		return stats
	}
	stats.Scanned = len(tasks)
	for _, task := range tasks {
		var payload playgroundImageTaskPayload
		_ = task.GetData(&payload)
		if ensurePlaygroundImageTaskDeadline(&payload, task.SubmitTime, now) {
			task.SetData(payload)
			won, updateErr := task.UpdateWithStatus(model.TaskStatusSubmitted)
			if updateErr != nil {
				common.SysError(fmt.Sprintf("failed to persist playground image task %s deadline: %s", task.TaskID, updateErr.Error()))
				continue
			}
			if !won {
				continue
			}
		}
		switch playgroundImageTaskReconcileActionAt(task, &payload, now) {
		case playgroundImageTaskReconcileExpire:
			markPlaygroundImageTaskFailure(task, "图像任务等待超时，请重新提交。")
			stats.Expired++
		case playgroundImageTaskReconcileResume:
			if _, statErr := os.Stat(payload.RequestFile); statErr != nil {
				markPlaygroundImageTaskFailure(task, "image task request payload unavailable")
				stats.Expired++
				continue
			}
			schedule(task)
			stats.Resumed++
		}
	}
	return stats
}

func playgroundImageTaskReconcileActionAt(task *model.Task, payload *playgroundImageTaskPayload, now time.Time) playgroundImageTaskReconcileAction {
	if task == nil || payload == nil || task.Platform != constant.TaskPlatformPlaygroundImage || !isPlaygroundImageTaskAction(task.Action) || task.Status != model.TaskStatusSubmitted {
		return playgroundImageTaskReconcileIgnore
	}
	if payload.DeadlineAt > 0 && now.Unix() >= payload.DeadlineAt {
		return playgroundImageTaskReconcileExpire
	}
	if strings.TrimSpace(payload.RequestFile) == "" {
		return playgroundImageTaskReconcileExpire
	}
	if payload.NextRetryAt > now.Unix() {
		return playgroundImageTaskReconcileIgnore
	}
	if payload.NextRetryAt <= 0 && task.SubmitTime > 0 && now.Unix()-task.SubmitTime < int64(playgroundImageTaskInitialGracePeriod()/time.Second) {
		return playgroundImageTaskReconcileIgnore
	}
	return playgroundImageTaskReconcileResume
}

func recoverInterruptedPlaygroundImageTaskOnStartup(task *model.Task) bool {
	if task == nil {
		return false
	}
	if task.Status != model.TaskStatusSubmitted && task.Status != model.TaskStatusInProgress {
		return false
	}
	var payload playgroundImageTaskPayload
	_ = task.GetData(&payload)
	if service.UsesDeliveryBasedImageBilling(payload.Model) && task.Status == model.TaskStatusInProgress {
		var response dto.ImageResponse
		body, err := os.ReadFile(payload.RequestFile + ".outputs")
		if err != nil || json.Unmarshal(body, &response) != nil || len(response.Data) == 0 {
			if payload.Model == dto.Seedream55Model && task.Quota > 0 {
				return markSeedreamImageTaskPending(task)
			}
			// Once claimed, a special image task could have reached the provider.
			// Startup may resume delivery of its verified output, but never its POST.
			return false
		}
		gopool.Go(func() { finishSeedreamImageTask(task, &response, http.StatusOK, payload.ActualQuota) })
		return true
	}
	now := time.Now()
	ensurePlaygroundImageTaskDeadline(&payload, task.SubmitTime, now)
	if payload.DeadlineAt > 0 && now.Unix() >= payload.DeadlineAt {
		return false
	}
	if payload.ActualQuota > 0 || task.Quota > 0 {
		return false
	}
	if strings.TrimSpace(payload.RequestFile) == "" {
		return false
	}
	if _, err := os.Stat(payload.RequestFile); err != nil {
		return false
	}
	fromStatus := task.Status
	task.Status = model.TaskStatusSubmitted
	task.Progress = "10%"
	task.StartTime = 0
	task.FailReason = ""
	task.FinishTime = 0
	task.SetData(payload)
	if won, err := task.UpdateWithStatus(fromStatus); err != nil {
		common.SysError(fmt.Sprintf("failed to recover submitted playground image task %s on startup: %s", task.TaskID, err.Error()))
		return false
	} else if !won {
		return true
	}
	delay := time.Duration(0)
	if payload.NextRetryAt > 0 {
		if remaining := time.Until(time.Unix(payload.NextRetryAt, 0)); remaining > 0 {
			delay = remaining
		}
	}
	userID := task.UserId
	taskID := task.TaskID
	userGroup := task.Group
	usingGroup := task.Group
	tokenName := payload.TokenName
	gopool.Go(func() {
		if delay > 0 {
			time.Sleep(delay)
		}
		runPlaygroundImageTask(taskID, userID, "", 0, userGroup, usingGroup, tokenName)
	})
	common.SysLog(fmt.Sprintf("recovered interrupted playground image task %s on startup", task.TaskID))
	return true
}

var (
	playgroundCredentialPattern        = regexp.MustCompile(`(?i)(bearer\s+|sk-)[A-Za-z0-9._\-]{8,}`)
	playgroundCredentialEncodedPattern = regexp.MustCompile(`(?i)(bearer%20|bearer\+|sk-)[A-Za-z0-9._\-%+]{8,}`)
	playgroundSecretClausePattern      = regexp.MustCompile(`(?i)\s*[,，;；]?\s*(api[_\s-]?key|apikey|bearer|token|secret|password|sk-)\s*[:=]?\s*[^,，;；\)）]*`)
	playgroundRequestIDPattern         = regexp.MustCompile(`(?i)\s*[\(（]?\s*(request[_\s-]?id|upstream[_\s-]?request[_\s-]?id)\s*[:=]\s*[^,，;；\)）\s]+[\)）]?`)
	playgroundInternalPrefixPattern    = regexp.MustCompile(`(?i)^\s*(upstream|provider|供应商|渠道)\s*(error|response|request\s+failed|rejected|返回|拒绝)?\s*[:：=\-]?\s*`)
	playgroundInternalClausePattern    = regexp.MustCompile(`(?i)\s*[\(（]?\s*(upstream\s+)?(channel|provider|供应商|渠道)\s*(#|id|[:=])\s*[^,，;；\)）]*[\)）]?`)
	playgroundStatusCodePrefixPattern  = regexp.MustCompile(`(?i)^\s*status[_\s-]?code\s*=\s*\d+\s*[,，:]?\s*`)
)

type playgroundImageTaskCreateResponse struct {
	TaskID    string `json:"task_id"`
	RequestID string `json:"request_id"`
	Status    string `json:"status"`
	PollURL   string `json:"poll_url"`
}

type openAIImageTaskCreateResponse struct {
	TaskID  string `json:"task_id"`
	ID      string `json:"id,omitempty"`
	Status  string `json:"status"`
	PollURL string `json:"poll_url"`
}

type openAIImageTaskListResponse struct {
	Data []map[string]interface{} `json:"data"`
}

type playgroundImageTaskPayload struct {
	Model             string                 `json:"model,omitempty"`
	DisplayModel      string                 `json:"display_model,omitempty"`
	Prompt            string                 `json:"prompt,omitempty"`
	Workflow          string                 `json:"workflow,omitempty"`
	RequestPath       string                 `json:"request_path,omitempty"`
	RequestMethod     string                 `json:"request_method,omitempty"`
	RequestFile       string                 `json:"request_file,omitempty"`
	ContentType       string                 `json:"content_type,omitempty"`
	RequestID         string                 `json:"request_id,omitempty"`
	TokenID           int                    `json:"token_id,omitempty"`
	TokenName         string                 `json:"token_name,omitempty"`
	UseAPIToken       bool                   `json:"use_api_token,omitempty"`
	ClientIP          string                 `json:"client_ip,omitempty"`
	Metadata          map[string]interface{} `json:"metadata,omitempty"`
	CachedURL         string                 `json:"cached_url,omitempty"`
	Item              *playgroundMediaItem   `json:"item,omitempty"`
	Items             []*playgroundMediaItem `json:"items,omitempty"`
	OriginalStatus    int                    `json:"original_status,omitempty"`
	Error             string                 `json:"error,omitempty"`
	ActualQuota       int                    `json:"actual_quota,omitempty"`
	RetryCount        int                    `json:"retry_count,omitempty"`
	MaxRetries        int                    `json:"max_retries,omitempty"`
	NextRetryAt       int64                  `json:"next_retry_at,omitempty"`
	DeadlineAt        int64                  `json:"deadline_at,omitempty"`
	LastRetryReason   string                 `json:"last_retry_reason,omitempty"`
	AttemptedChannels []int                  `json:"attempted_channels,omitempty"`
	LastStatusCode    int                    `json:"last_status_code,omitempty"`
	LastFailureKind   string                 `json:"last_failure_kind,omitempty"`
}

type playgroundImageTaskResultCapture struct {
	Response             *dto.ImageResponse
	Usage                *dto.Usage
	Quota                int
	LastFailureReason    string
	LastFailureChannelID int
}

func PlaygroundCreateImageTask(c *gin.Context) {
	createImageTask(c, false)
}

func V1CreateImageTask(c *gin.Context) {
	createImageTask(c, true)
}

func createImageTask(c *gin.Context, openAICompat bool) {
	path := resolvePlaygroundImageTaskRequestPath(c)
	if path != "/pg/images/generations" && path != "/pg/images/edits" {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "invalid image task endpoint"})
		return
	}

	bodyStorage, err := common.GetBodyStorage(c)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "failed to read image request"})
		return
	}
	bodyBytes, err := bodyStorage.Bytes()
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "failed to copy image request"})
		return
	}
	if len(bodyBytes) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "empty image request"})
		return
	}

	var imageReq dto.ImageRequest
	if err := parsePlaygroundImageTaskRequest(c, &imageReq); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "invalid image request"})
		return
	}
	if service.IsRetiredImageModelName(imageReq.Model) {
		c.JSON(http.StatusNotFound, gin.H{"success": false, "message": "该模型已下架，请选择其他模型。"})
		return
	}
	displayModel := service.PublicImageModelDisplayName(imageReq.Model, "")
	if normalizedModel, publicAlias, changed := normalizePlaygroundImageProductModelNameForRelay(imageReq.Model); changed {
		imageReq.Model = normalizedModel
		displayModel = service.PublicImageModelDisplayName(normalizedModel, publicAlias)
		if publicAlias != "" {
			middleware.SetPublicImageModelAlias(c, publicAlias)
		}
	}
	if displayModel == "" {
		displayModel = imageReq.Model
	}
	if strings.TrimSpace(imageReq.Model) == "" {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "model is required"})
		return
	}
	if imageReq.Model == dto.Seedream55Model {
		if path != "/pg/images/generations" {
			c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "豆包绘图请使用图片生成端点"})
			return
		}
		if _, err := dto.Seedream55QuoteForRequest(&imageReq); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": err.Error()})
			return
		}
	} else if strings.TrimSpace(imageReq.Prompt) == "" {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "prompt is required"})
		return
	}
	if playgroundPromptTooLong(imageReq.Prompt) {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "prompt is too long"})
		return
	}
	if normalizedBody, ok := normalizePlaygroundImageTaskPayload(bodyBytes, &imageReq); ok {
		bodyBytes = normalizedBody
		if err := replacePlaygroundRequestBody(c, bodyBytes, c.Request.Header.Get("Content-Type")); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "failed to prepare image request"})
			return
		}
	}
	if dto.IsNanoBanana3Model(imageReq.Model) {
		if err := prepareNanoBanana3Image(&imageReq, c.GetInt("id")); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": err.Error()})
			return
		}
	}
	if path == "/pg/images/edits" {
		materializedBody, contentType, changed, status, materializeErr := materializePlaygroundStoredImageEdit(c, bodyBytes)
		if materializeErr != nil {
			if status == 0 {
				status = http.StatusBadRequest
			}
			c.JSON(status, gin.H{"success": false, "message": materializeErr.Error()})
			return
		}
		if changed {
			bodyBytes = materializedBody
			if err := replacePlaygroundRequestBody(c, bodyBytes, contentType); err != nil {
				c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "failed to prepare stored image request"})
				return
			}
			imageReq = dto.ImageRequest{}
			if err := parsePlaygroundImageTaskRequest(c, &imageReq); err != nil {
				c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "invalid stored image request"})
				return
			}
		}
	}
	if dto.IsQunaImageModel(imageReq.Model) {
		if err := helper.ValidateQunaImageRequest(c, &imageReq, relayconstant.Path2RelayMode(path)); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": err.Error()})
			return
		}
	}
	if imageReq.Model == dto.Flux31Model {
		if err := validateFlux31Request(c, &imageReq, relayconstant.Path2RelayMode(path)); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": err.Error()})
			return
		}
	}
	usingGroup, userGroup, err := resolvePlaygroundImageTaskGroup(c, &imageReq)
	if err != nil {
		c.JSON(http.StatusForbidden, gin.H{"success": false, "message": err.Error()})
		return
	}
	if !openAICompat {
		if benefitToken, ok, err := model.GetActiveImageBenefitTokenForUser(c.GetInt("id"), imageReq.Model); err != nil {
			logger.LogError(c, "failed to load image benefit token: "+err.Error())
		} else if ok {
			if err := middleware.SetupContextForToken(c, benefitToken); err != nil {
				c.JSON(http.StatusForbidden, gin.H{"success": false, "message": err.Error()})
				return
			}
			if benefitToken.Group != "" {
				usingGroup = benefitToken.Group
			}
		}
	}

	taskID := model.GenerateTaskID()
	requestID := c.GetString(common.RequestIdKey)
	if requestID == "" {
		requestID = common.GetTimeString() + common.GetRandomString(8)
		c.Set(common.RequestIdKey, requestID)
	}
	contentType := c.Request.Header.Get("Content-Type")
	requestFile, err := persistPlaygroundImageTaskRequest(c.GetInt("id"), taskID, bodyBytes)
	if err != nil {
		logger.LogError(c, "failed to persist playground image task request: "+err.Error())
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "failed to persist image task"})
		return
	}

	action := constant.TaskActionImageGenerate
	workflow := "文生图"
	if path == "/pg/images/edits" {
		action = constant.TaskActionImageEdit
		workflow = "图像修改"
	} else if imageReq.Model == dto.Seedream55Model && len(imageReq.Image) > 0 {
		action = constant.TaskActionImageEdit
		workflow = "参考图改图"
		if imageReq.LayerDecomposition {
			workflow = "图层拆分"
		}
	}

	now := time.Now().Unix()
	payload := playgroundImageTaskPayload{
		Model:         truncatePlaygroundText(imageReq.Model, 160),
		DisplayModel:  truncatePlaygroundText(displayModel, 160),
		Prompt:        truncatePlaygroundText(imageReq.Prompt, 3000),
		Workflow:      workflow,
		RequestPath:   path,
		RequestMethod: http.MethodPost,
		RequestFile:   requestFile,
		ContentType:   truncatePlaygroundText(contentType, 300),
		RequestID:     requestID,
		TokenID:       c.GetInt("token_id"),
		TokenName:     truncatePlaygroundText(c.GetString("token_name"), 160),
		UseAPIToken:   openAICompat,
		ClientIP:      c.ClientIP(),
		Metadata: map[string]interface{}{
			"endpoint": path,
			"async":    true,
			"group":    usingGroup,
		},
		MaxRetries: playgroundImageTaskRetryTimes(),
		DeadlineAt: now + int64(playgroundImageTaskDeadlineDuration()/time.Second),
	}
	annotatePlaygroundImageRequestMetadata(payload.Metadata, &imageReq)
	task := &model.Task{
		TaskID:     taskID,
		Platform:   constant.TaskPlatformPlaygroundImage,
		UserId:     c.GetInt("id"),
		Group:      truncatePlaygroundText(usingGroup, 50),
		Action:     action,
		Status:     model.TaskStatusSubmitted,
		Progress:   "5%",
		SubmitTime: now,
		Properties: model.Properties{
			Input:           truncatePlaygroundText(imageReq.Prompt, 3000),
			OriginModelName: truncatePlaygroundText(imageReq.Model, 160),
		},
	}
	task.SetData(payload)
	if err := task.Insert(); err != nil {
		_ = os.Remove(requestFile)
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "failed to create image task"})
		return
	}
	recordPlaygroundImageTaskSubmittedLog(c, task, &payload, &imageReq)

	userID := c.GetInt("id")
	username := c.GetString("username")
	role := c.GetInt("role")
	tokenName := c.GetString("token_name")
	gopool.Go(func() {
		runPlaygroundImageTask(task.TaskID, userID, username, role, userGroup, usingGroup, tokenName)
	})

	if openAICompat {
		c.JSON(http.StatusOK, openAIImageTaskCreateResponse{
			TaskID:  taskID,
			ID:      taskID,
			Status:  string(task.Status),
			PollURL: "/v1/images/tasks/" + taskID,
		})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data": playgroundImageTaskCreateResponse{
			TaskID:    taskID,
			RequestID: requestID,
			Status:    string(task.Status),
			PollURL:   "/pg/images/tasks/" + taskID,
		},
	})
}

func parsePlaygroundImageTaskRequest(c *gin.Context, imageReq *dto.ImageRequest) error {
	if c == nil || c.Request == nil || imageReq == nil {
		return errors.New("invalid image request")
	}
	if strings.Contains(c.Request.Header.Get("Content-Type"), gin.MIMEMultipartPOSTForm) {
		return parsePlaygroundImageTaskMultipartRequest(c, imageReq)
	}
	return common.UnmarshalBodyReusable(c, imageReq)
}

func normalizePlaygroundImageTaskPayload(body []byte, imageReq *dto.ImageRequest) ([]byte, bool) {
	if len(body) == 0 || imageReq == nil {
		return nil, false
	}
	var payload map[string]interface{}
	if err := json.Unmarshal(body, &payload); err != nil || payload == nil {
		return nil, false
	}
	changed := normalizePlaygroundImageTaskRequest(imageReq, payload)
	if !changed {
		return nil, false
	}
	normalized, err := json.Marshal(payload)
	if err != nil {
		return nil, false
	}
	return normalized, true
}

func normalizePlaygroundImageTaskRequest(imageReq *dto.ImageRequest, payload map[string]interface{}) bool {
	if imageReq == nil || payload == nil {
		return false
	}
	changed := false
	if normalizePlaygroundImageTaskModel(imageReq, payload) {
		changed = true
	}
	if normalizePlaygroundImageTaskResponseFormat(imageReq, payload) {
		changed = true
	}
	if normalizePlaygroundImageTaskCount(imageReq, payload) {
		changed = true
	}
	aspectRatio := strings.TrimSpace(imageReq.AspectRatio)
	imageSize := strings.TrimSpace(imageReq.ImageSize)
	resolution := strings.TrimSpace(imageReq.Resolution)
	if aspectRatio == "" {
		aspectRatio = firstNonEmptyNestedString(payload, []string{"responseFormat", "image", "aspectRatio"}, []string{"generationConfig", "imageConfig", "aspectRatio"}, []string{"generationConfig", "responseFormat", "image", "aspectRatio"}, []string{"extra_body", "google", "image_config", "aspect_ratio"})
	}
	if imageSize == "" {
		imageSize = firstNonEmptyNestedString(payload, []string{"responseFormat", "image", "imageSize"}, []string{"generationConfig", "imageConfig", "imageSize"}, []string{"generationConfig", "responseFormat", "image", "imageSize"}, []string{"extra_body", "google", "image_config", "image_size"})
	}
	if resolution == "" {
		resolution = firstNonEmptyNestedString(payload, []string{"resolution"})
	}
	if resolution == "" && imageSize != "" {
		resolution = imageSize
	}
	if imageSize == "" && resolution != "" {
		imageSize = resolution
	}
	if aspectRatio != "" && strings.TrimSpace(imageReq.AspectRatio) == "" {
		imageReq.AspectRatio = aspectRatio
		payload["aspect_ratio"] = aspectRatio
		changed = true
	}
	if resolution != "" && strings.TrimSpace(imageReq.Resolution) == "" {
		imageReq.Resolution = resolution
		payload["resolution"] = resolution
		changed = true
	}
	if imageSize != "" && strings.TrimSpace(imageReq.ImageSize) == "" {
		imageReq.ImageSize = imageSize
		payload["image_size"] = imageSize
		changed = true
	}
	isDiscountImage2 := strings.EqualFold(imageReq.Model, service.PublicDiscountImage2ModelName) ||
		strings.EqualFold(imageReq.Model, service.InternalDiscountImage2ModelName)
	if (aspectRatio != "" || imageSize != "") && !isDiscountImage2 {
		if ensureGoogleImageConfig(payload, aspectRatio, imageSize) {
			changed = true
		}
		if raw, err := json.Marshal(payload["extra_body"]); err == nil && len(raw) > 0 {
			imageReq.ExtraBody = raw
		}
	}
	return changed
}

func normalizePlaygroundImageTaskModel(imageReq *dto.ImageRequest, payload map[string]interface{}) bool {
	normalized, _, changed := normalizePlaygroundImageProductModelNameForRelay(imageReq.Model)
	if !changed {
		return false
	}
	imageReq.Model = normalized
	payload["model"] = normalized
	return true
}

func normalizePlaygroundImageTaskResponseFormat(imageReq *dto.ImageRequest, payload map[string]interface{}) bool {
	if imageReq == nil || payload == nil || !strings.EqualFold(strings.TrimSpace(imageReq.Model), "grok-imagine-image") {
		return false
	}
	if strings.EqualFold(strings.TrimSpace(imageReq.ResponseFormat), "b64_json") {
		return false
	}
	imageReq.ResponseFormat = "b64_json"
	payload["response_format"] = "b64_json"
	return true
}

func normalizePlaygroundImageProductModelName(modelName string) (string, bool) {
	normalized, _, changed := normalizePlaygroundImageProductModelNameForRelay(modelName)
	return normalized, changed
}

func normalizePlaygroundImageProductModelNameForRelay(modelName string) (string, string, bool) {
	return service.NormalizeImageGenerationModelName(modelName)
}

func playgroundImagePayloadDisplayModel(payload *playgroundImageTaskPayload) string {
	if payload == nil {
		return ""
	}
	return service.PublicImageModelDisplayName(payload.Model, payload.DisplayModel)
}

func playgroundImageTaskDisplayModel(task *model.Task, payload *playgroundImageTaskPayload) string {
	if displayModel := playgroundImagePayloadDisplayModel(payload); displayModel != "" {
		return displayModel
	}
	if task == nil {
		return ""
	}
	return service.PublicImageModelDisplayName(task.Properties.OriginModelName, "")
}

func sanitizePlaygroundImageTaskPayloadForResponse(payload *playgroundImageTaskPayload, displayModel string) {
	if payload == nil {
		return
	}
	payload.RequestFile = ""
	payload.TokenID = 0
	payload.TokenName = ""
	payload.UseAPIToken = false
	payload.ClientIP = ""
	payload.AttemptedChannels = nil
	payload.LastStatusCode = 0
	payload.LastFailureKind = ""
	if payload.Error != "" {
		payload.Error = publicPlaygroundTaskFailureReason(payload.Error)
	}
	if payload.LastRetryReason != "" {
		payload.LastRetryReason = publicPlaygroundTaskFailureReason(payload.LastRetryReason)
	}
	if displayModel == "" {
		return
	}
	payload.Model = displayModel
	payload.DisplayModel = displayModel
	if payload.Item == nil {
		return
	}
	item := *payload.Item
	item.Model = displayModel
	if len(item.Metadata) > 0 {
		metadata := make(map[string]interface{}, len(item.Metadata))
		for key, value := range item.Metadata {
			metadata[key] = value
		}
		if _, ok := metadata["model"]; ok {
			metadata["model"] = displayModel
		}
		item.Metadata = metadata
	}
	payload.Item = &item
}

const playgroundImageMaxCount = uint(10)

func normalizePlaygroundImageTaskCount(imageReq *dto.ImageRequest, payload map[string]interface{}) bool {
	raw, exists := payload["n"]
	if !exists {
		return false
	}
	n, ok := parsePlaygroundImageTaskCount(raw)
	if !ok || n == 0 {
		delete(payload, "n")
		imageReq.N = nil
		return true
	}
	if n > playgroundImageMaxCount {
		n = playgroundImageMaxCount
	}
	if imageReq.N == nil || *imageReq.N != n {
		imageReq.N = &n
	}
	if current, ok := raw.(float64); ok && current == float64(n) {
		return false
	}
	payload["n"] = float64(n)
	return true
}

func parsePlaygroundImageTaskCount(raw interface{}) (uint, bool) {
	switch value := raw.(type) {
	case float64:
		maxUint := uint64(^uint(0))
		if value <= 0 || value > float64(maxUint) || value != float64(uint64(value)) {
			return 0, false
		}
		return uint(value), true
	case string:
		parsed, err := strconv.ParseUint(strings.TrimSpace(value), 10, 32)
		if err != nil || parsed == 0 {
			return 0, false
		}
		return uint(parsed), true
	case json.Number:
		parsed, err := strconv.ParseUint(strings.TrimSpace(value.String()), 10, 32)
		if err != nil || parsed == 0 {
			return 0, false
		}
		return uint(parsed), true
	default:
		return 0, false
	}
}

func firstNonEmptyNestedString(payload map[string]interface{}, paths ...[]string) string {
	for _, path := range paths {
		if value := nestedString(payload, path...); value != "" {
			return value
		}
	}
	return ""
}

func nestedString(payload map[string]interface{}, path ...string) string {
	var current interface{} = payload
	for _, key := range path {
		m, ok := current.(map[string]interface{})
		if !ok {
			return ""
		}
		current = m[key]
	}
	switch value := current.(type) {
	case string:
		return strings.TrimSpace(value)
	default:
		return ""
	}
}

func ensureGoogleImageConfig(payload map[string]interface{}, aspectRatio string, imageSize string) bool {
	extraBody := ensureMap(payload, "extra_body")
	google := ensureMap(extraBody, "google")
	imageConfig := ensureMap(google, "image_config")
	changed := false
	if aspectRatio != "" && isPlaygroundImageTaskBlankValue(imageConfig["aspect_ratio"]) {
		imageConfig["aspect_ratio"] = aspectRatio
		changed = true
	}
	if imageSize != "" && isPlaygroundImageTaskBlankValue(imageConfig["image_size"]) {
		imageConfig["image_size"] = imageSize
		changed = true
	}
	return changed
}

func isPlaygroundImageTaskBlankValue(value interface{}) bool {
	if value == nil {
		return true
	}
	return strings.TrimSpace(fmt.Sprint(value)) == ""
}

func ensureMap(parent map[string]interface{}, key string) map[string]interface{} {
	if parent == nil {
		return map[string]interface{}{}
	}
	if existing, ok := parent[key].(map[string]interface{}); ok && existing != nil {
		return existing
	}
	created := map[string]interface{}{}
	parent[key] = created
	return created
}

func parsePlaygroundImageTaskMultipartRequest(c *gin.Context, imageReq *dto.ImageRequest) error {
	form, err := common.ParseMultipartFormReusable(c)
	if err != nil {
		return err
	}
	defer form.RemoveAll()

	formValue := func(key string) string {
		values := form.Value[key]
		if len(values) == 0 {
			return ""
		}
		return strings.TrimSpace(values[0])
	}

	imageReq.Model = formValue("model")
	imageReq.Prompt = formValue("prompt")
	imageReq.Size = formValue("size")
	imageReq.Quality = formValue("quality")
	imageReq.AspectRatio = formValue("aspect_ratio")
	imageReq.Resolution = formValue("resolution")
	imageReq.ImageSize = formValue("image_size")
	imageReq.ResponseFormat = formValue("response_format")
	if rawN := formValue("n"); rawN != "" {
		n, ok := parsePlaygroundImageTaskCount(rawN)
		if !ok {
			return fmt.Errorf("invalid image count")
		}
		imageReq.N = &n
	}
	imageReq.Stream = parsePlaygroundImageTaskBoolPointer(formValue("stream"))
	imageReq.Watermark = parsePlaygroundImageTaskBoolPointer(formValue("watermark"))
	imageReq.Extra = map[string]json.RawMessage{}

	rawFields := map[string]*json.RawMessage{
		"style":              &imageReq.Style,
		"user":               &imageReq.User,
		"extra_fields":       &imageReq.ExtraFields,
		"background":         &imageReq.Background,
		"moderation":         &imageReq.Moderation,
		"output_format":      &imageReq.OutputFormat,
		"output_compression": &imageReq.OutputCompression,
		"partial_images":     &imageReq.PartialImages,
		"extra_body":         &imageReq.ExtraBody,
		"images":             &imageReq.Images,
		"mask":               &imageReq.Mask,
		"input_fidelity":     &imageReq.InputFidelity,
		"watermark_enabled":  &imageReq.WatermarkEnabled,
		"user_id":            &imageReq.UserId,
		"image":              &imageReq.Image,
		"responseFormat":     &imageReq.ResponseFormatObj,
		"generationConfig":   &imageReq.GenerationConfig,
	}
	for key, target := range rawFields {
		if value := formValue(key); value != "" {
			*target = playgroundImageTaskFormRawMessage(value)
		}
	}

	for key, values := range form.Value {
		if _, ok := rawFields[key]; ok {
			continue
		}
		if isPlaygroundImageTaskKnownFormField(key) || len(values) == 0 {
			continue
		}
		imageReq.Extra[key] = playgroundImageTaskFormRawMessage(values[0])
	}
	return nil
}

func parsePlaygroundImageTaskBoolPointer(value string) *bool {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "true", "1", "yes", "on":
		v := true
		return &v
	case "false", "0", "no", "off":
		v := false
		return &v
	default:
		return nil
	}
}

func playgroundImageTaskFormRawMessage(value string) json.RawMessage {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return nil
	}
	if json.Valid([]byte(trimmed)) {
		return json.RawMessage(trimmed)
	}
	raw, err := json.Marshal(trimmed)
	if err != nil {
		return nil
	}
	return raw
}

func isPlaygroundImageTaskKnownFormField(key string) bool {
	switch key {
	case "model", "prompt", "n", "size", "quality", "aspect_ratio", "resolution", "image_size", "response_format", "stream", "watermark":
		return true
	default:
		return false
	}
}

func PlaygroundGetImageTask(c *gin.Context) {
	taskID := strings.TrimSpace(c.Param("task_id"))
	if taskID == "" {
		taskID = strings.TrimSpace(c.Query("task_id"))
	}
	task, exists, err := model.GetByTaskId(c.GetInt("id"), taskID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "failed to read image task"})
		return
	}
	if !exists || task.Platform != constant.TaskPlatformPlaygroundImage || !isPlaygroundImageTaskAction(task.Action) {
		c.JSON(http.StatusNotFound, gin.H{"success": false, "message": "image task not found"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": taskToPlaygroundImageTask(task)})
}

func V1GetImageTask(c *gin.Context) {
	taskID := strings.TrimSpace(c.Param("task_id"))
	if taskID == "" {
		taskID = strings.TrimSpace(c.Query("task_id"))
	}
	task, exists, err := model.GetByTaskId(c.GetInt("id"), taskID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"message": "failed to read image task"}})
		return
	}
	if !exists || task.Platform != constant.TaskPlatformPlaygroundImage || !isPlaygroundImageTaskAction(task.Action) {
		c.JSON(http.StatusNotFound, gin.H{"error": gin.H{"message": "image task not found"}})
		return
	}
	c.JSON(http.StatusOK, taskToOpenAIImageTask(task))
}

func PlaygroundListImageTasks(c *gin.Context) {
	query := model.SyncTaskQueryParams{
		Platform:       constant.TaskPlatformPlaygroundImage,
		StartTimestamp: time.Now().Add(-playgroundMediaRetentionDuration()).Unix(),
	}
	if taskID := strings.TrimSpace(c.Query("task_id")); taskID != "" {
		query.TaskID = taskID
	}
	tasks := model.TaskGetAllUserTask(c.GetInt("id"), 0, 50, query)
	items := make([]gin.H, 0, len(tasks))
	for _, task := range tasks {
		if task == nil || !isPlaygroundImageTaskAction(task.Action) {
			continue
		}
		items = append(items, taskToPlaygroundImageTask(task))
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"items": items}})
}

func V1ListImageTasks(c *gin.Context) {
	query := model.SyncTaskQueryParams{
		Platform:       constant.TaskPlatformPlaygroundImage,
		StartTimestamp: time.Now().Add(-playgroundMediaRetentionDuration()).Unix(),
	}
	if taskID := strings.TrimSpace(c.Query("task_id")); taskID != "" {
		query.TaskID = taskID
	}
	tasks := model.TaskGetAllUserTask(c.GetInt("id"), 0, 50, query)
	items := make([]map[string]interface{}, 0, len(tasks))
	for _, task := range tasks {
		if task == nil || !isPlaygroundImageTaskAction(task.Action) {
			continue
		}
		items = append(items, taskToOpenAIImageTask(task))
	}
	c.JSON(http.StatusOK, openAIImageTaskListResponse{Data: items})
}

func resolvePlaygroundImageTaskGroup(c *gin.Context, imageReq *dto.ImageRequest) (string, string, error) {
	userGroup := strings.TrimSpace(common.GetContextKeyString(c, constant.ContextKeyUserGroup))
	if userGroup == "" {
		userGroup = strings.TrimSpace(c.GetString("user_group"))
	}
	if userGroup == "" {
		userGroup = strings.TrimSpace(c.GetString("group"))
	}
	if userGroup == "" {
		if userCache, err := model.GetUserCache(c.GetInt("id")); err == nil && userCache != nil {
			userGroup = strings.TrimSpace(userCache.Group)
		}
	}

	usingGroup := strings.TrimSpace(common.GetContextKeyString(c, constant.ContextKeyUsingGroup))
	if usingGroup == "" {
		usingGroup = userGroup
	}
	requestedGroup := strings.TrimSpace(playgroundImageRequestExtraString(imageReq, "group"))
	if requestedGroup != "" {
		if !service.GroupInUserUsableGroups(userGroup, requestedGroup) && requestedGroup != userGroup {
			return "", userGroup, errors.New("无权访问该分组")
		}
		usingGroup = requestedGroup
	}
	if usingGroup == "" {
		usingGroup = "default"
	}
	if userGroup == "" {
		userGroup = usingGroup
	}
	common.SetContextKey(c, constant.ContextKeyUserGroup, userGroup)
	common.SetContextKey(c, constant.ContextKeyUsingGroup, usingGroup)
	common.SetContextKey(c, constant.ContextKeyTokenGroup, usingGroup)
	c.Set("group", userGroup)
	c.Set("user_group", userGroup)
	return usingGroup, userGroup, nil
}

func playgroundImageRequestExtraString(imageReq *dto.ImageRequest, key string) string {
	if imageReq == nil || imageReq.Extra == nil {
		return ""
	}
	raw, ok := imageReq.Extra[key]
	if !ok || len(raw) == 0 {
		return ""
	}
	var value string
	if err := common.Unmarshal(raw, &value); err == nil {
		return value
	}
	return strings.Trim(strings.TrimSpace(string(raw)), `"`)
}

func annotatePlaygroundImageRequestMetadata(metadata map[string]interface{}, request *dto.ImageRequest) {
	if metadata == nil || request == nil {
		return
	}
	size := strings.TrimSpace(request.Size)
	if size != "" {
		metadata["requested_size"] = size
		metadata["effective_size"] = size
	}
	if resolution := strings.TrimSpace(request.Resolution); resolution != "" {
		metadata["resolution"] = resolution
	}
	if imageSize := strings.TrimSpace(request.ImageSize); imageSize != "" {
		metadata["image_size"] = imageSize
	}
	if aspectRatio := strings.TrimSpace(request.AspectRatio); aspectRatio != "" {
		metadata["aspect_ratio"] = aspectRatio
	}
	if len(request.ResponseFormatObj) > 0 {
		metadata["responseFormat"] = json.RawMessage(request.ResponseFormatObj)
	}
	if len(request.GenerationConfig) > 0 {
		metadata["generationConfig"] = json.RawMessage(request.GenerationConfig)
	}
}

func recordPlaygroundImageTaskSubmittedLog(c *gin.Context, task *model.Task, payload *playgroundImageTaskPayload, request *dto.ImageRequest) {
	if c == nil || task == nil || payload == nil || request == nil || model.LOG_DB == nil {
		return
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
		"媒体工坊图片任务生成中",
		fmt.Sprintf("任务ID %s", task.TaskID),
		fmt.Sprintf("请求ID %s", payload.RequestID),
		fmt.Sprintf("模式 %s", payload.Workflow),
		fmt.Sprintf("大小 %s", size),
		fmt.Sprintf("清晰度 %s", quality),
		fmt.Sprintf("生成数量 %d", imageN),
	}
	other := map[string]interface{}{
		"task_id":               task.TaskID,
		"request_id":            payload.RequestID,
		"request_path":          payload.RequestPath,
		"request_phase":         "submitted",
		"task_status":           string(task.Status),
		"playground_image_task": true,
		"media_kind":            "image",
		"workflow":              payload.Workflow,
		"async":                 true,
		"result_url":            "",
		"image_url":             "",
		"cached_url":            "",
		"size":                  size,
		"quality":               quality,
		"n":                     imageN,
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
	other = model.BuildRequestAuditOther(c, other)
	username := c.GetString("username")
	if username == "" {
		username, _ = model.GetUsernameById(task.UserId, false)
	}
	log := &model.Log{
		UserId:    task.UserId,
		Username:  username,
		CreatedAt: common.GetTimestamp(),
		Type:      model.LogTypeConsume,
		Content:   strings.Join(contentParts, "，"),
		TokenName: c.GetString("token_name"),
		ModelName: playgroundImageTaskDisplayModel(task, payload),
		Quota:     0,
		ChannelId: 0,
		TokenId:   c.GetInt("token_id"),
		UseTime:   0,
		IsStream:  false,
		Group:     task.Group,
		Ip:        model.ResolveAuditClientIP(c),
		RequestId: payload.RequestID,
		Other:     common.MapToJsonStr(other),
	}
	if err := model.LOG_DB.Create(log).Error; err != nil {
		logger.LogError(c, "failed to record playground image task submitted log: "+err.Error())
	}
}

func runPlaygroundImageTask(taskID string, userID int, username string, role int, userGroup string, usingGroup string, tokenName string) {
	select {
	case playgroundImageWorkerSem <- struct{}{}:
		defer func() { <-playgroundImageWorkerSem }()
	default:
		if task, exists, err := model.GetByTaskId(userID, taskID); err == nil && exists && task != nil {
			retryOrFailPlaygroundImageTask(task, "server busy, please retry later", http.StatusServiceUnavailable, userID, username, role, userGroup, usingGroup, tokenName)
		}
		return
	}

	task, exists, err := model.GetByTaskId(userID, taskID)
	if err != nil || !exists || task == nil {
		common.SysLog(fmt.Sprintf("playground image task %s not found for user %d", taskID, userID))
		return
	}
	var payload playgroundImageTaskPayload
	_ = task.GetData(&payload)
	now := time.Now()
	ensurePlaygroundImageTaskDeadline(&payload, task.SubmitTime, now)
	if payload.DeadlineAt > 0 && now.Unix() >= payload.DeadlineAt {
		task.SetData(payload)
		markPlaygroundImageTaskFailure(task, "图像任务等待超时，请重新提交。")
		return
	}
	if payload.RequestFile == "" {
		markPlaygroundImageTaskFailure(task, "image task request payload missing")
		return
	}
	bodyBytes, err := os.ReadFile(payload.RequestFile)
	if err != nil {
		markPlaygroundImageTaskFailure(task, "image task request payload unavailable")
		return
	}

	task.SetData(payload)
	if !claimPlaygroundImageTaskForRun(task, now) {
		return
	}

	attemptTimeout, ok := playgroundImageTaskAttemptTimeout(&payload, time.Now())
	if !ok {
		markPlaygroundImageTaskFailure(task, "图像任务等待超时，请重新提交。")
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), attemptTimeout)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, payload.RequestPath, bytes.NewReader(bodyBytes))
	if err != nil {
		markPlaygroundImageTaskFailure(task, "failed to prepare image task request")
		return
	}
	request.RemoteAddr = "127.0.0.1:0"
	if ip := strings.TrimSpace(payload.ClientIP); ip != "" {
		request.RemoteAddr = ip + ":0"
	}
	if payload.ContentType != "" {
		request.Header.Set("Content-Type", payload.ContentType)
	}
	request.Header.Set("Accept", "application/json")
	request.Header.Set("X-Playground-Image-Async-Task", task.TaskID)

	userCache, err := model.GetUserCache(userID)
	if err != nil || userCache == nil {
		markPlaygroundImageTaskFailure(task, "failed to read user context")
		return
	}
	if userGroup == "" {
		userGroup = userCache.Group
	}
	if usingGroup == "" {
		usingGroup = task.Group
	}
	if usingGroup == "" {
		usingGroup = userGroup
	}

	recorder := httptest.NewRecorder()
	capture := &playgroundImageTaskResultCapture{}
	engine := gin.New()
	var relayCtx *gin.Context
	engine.Use(func(ginCtx *gin.Context) {
		ginCtx.Next()
		common.CleanupBodyStorage(ginCtx)
	})
	engine.Use(func(ginCtx *gin.Context) {
		seedPlaygroundImageTaskContext(ginCtx, userID, username, role, userGroup, usingGroup, tokenName, &payload, task.TaskID, bodyBytes, capture)
	})
	engine.Use(middleware.Distribute())
	engine.POST("/pg/images/generations", func(ginCtx *gin.Context) {
		relayCtx = ginCtx
		Relay(ginCtx, types.RelayFormatOpenAIImage)
	})
	engine.POST("/pg/images/edits", func(ginCtx *gin.Context) {
		relayCtx = ginCtx
		Relay(ginCtx, types.RelayFormatOpenAIImage)
	})
	engine.ServeHTTP(recorder, request)
	if recorder.Code >= http.StatusBadRequest {
		reason := resolvePlaygroundImageTaskFailureReason(capture, task.UserId, payload.RequestID, recorder.Body.Bytes(), recorder.Code)
		if relayCtx != nil && relayCtx.GetBool(service.Seedream55AcceptanceUncertainKey) {
			markSeedreamImageTaskPending(task)
			return
		}
		recordPlaygroundImageTaskAttempt(task, &payload, relayCtx, capture, recorder.Code, reason)
		if recorder.Header().Get("X-AIPHUI-Retryable") == "false" {
			markPlaygroundImageTaskFailure(task, reason)
			return
		}
		retryOrFailPlaygroundImageTask(task, reason, recorder.Code, userID, username, role, userGroup, usingGroup, tokenName)
		return
	}

	var response dto.ImageResponse
	responseBody := recorder.Body.Bytes()
	if err := common.Unmarshal(responseBody, &response); err != nil || len(response.Data) == 0 {
		if msg := extractPlaygroundImageTaskError(responseBody, recorder.Code); msg != "" {
			reason := resolvePlaygroundImageTaskFailureReason(capture, task.UserId, payload.RequestID, responseBody, recorder.Code)
			recordPlaygroundImageTaskAttempt(task, &payload, relayCtx, capture, recorder.Code, reason)
			retryOrFailPlaygroundImageTask(task, reason, recorder.Code, userID, username, role, userGroup, usingGroup, tokenName)
		} else {
			recordPlaygroundImageTaskAttempt(task, &payload, relayCtx, capture, recorder.Code, "image task completed without a usable image")
			markPlaygroundImageTaskFailure(task, "image task completed without a usable image")
		}
		return
	}
	capture.Response = &response

	if service.UsesDeliveryBasedImageBilling(payload.Model) {
		// A restart during media transfer may resume this exact response, never another generation.
		if err := saveSeedreamImageTaskResponse(payload.RequestFile, responseBody); err != nil {
			logger.LogError(relayCtx, "failed to checkpoint generated images for task "+taskID)
		}
		latest, found, err := model.GetByTaskId(userID, taskID)
		if err != nil || !found || latest == nil || latest.Status != model.TaskStatusInProgress {
			return
		}
		task = latest
		finishSeedreamImageTask(task, &response, recorder.Code, capture.Quota)
		return
	}

	task, exists, err = model.GetByTaskId(userID, taskID)
	if err != nil || !exists || task == nil {
		return
	}

	// The generation timeout is independent of the completed image transfer.
	// Keep a separate download budget inside the existing overall task deadline.
	deliveryCtx, cancelDelivery := context.WithDeadline(context.Background(), time.Unix(payload.DeadlineAt, 0))
	defer cancelDelivery()
	cacheCtx := relayCtx.Copy()
	cacheCtx.Request = relayCtx.Request.WithContext(deliveryCtx)
	item, err := cacheFirstPlaygroundImageTaskResult(cacheCtx, task, &payload, capture.Response)
	if err != nil {
		recordPlaygroundImageTaskAttempt(task, &payload, relayCtx, capture, recorder.Code, err.Error())
		markPlaygroundImageTaskFailure(task, err.Error())
		return
	}
	if refreshedTask, exists, err := model.GetByTaskId(userID, taskID); err == nil && exists && refreshedTask != nil {
		task = refreshedTask
		_ = task.GetData(&payload)
	}
	markPlaygroundImageTaskSuccess(task, item, &payload, recorder.Code, capture.Quota)
}

func claimPlaygroundImageTaskForRun(task *model.Task, now time.Time) bool {
	if task == nil || task.Status != model.TaskStatusSubmitted {
		return false
	}
	fromStatus := task.Status
	task.Status = model.TaskStatusInProgress
	task.Progress = "15%"
	task.StartTime = now.Unix()
	won, err := task.UpdateWithStatus(fromStatus)
	if err != nil {
		logger.LogError(nil, fmt.Sprintf("failed to mark playground image task %s in progress: %s", task.TaskID, err.Error()))
		return false
	}
	return won
}

func retryOrFailPlaygroundImageTask(task *model.Task, reason string, status int, userID int, username string, role int, userGroup string, usingGroup string, tokenName string) {
	if requeuePlaygroundImageTask(task, reason, status, userID, username, role, userGroup, usingGroup, tokenName) {
		return
	}
	markPlaygroundImageTaskFailure(task, reason)
}

func requeuePlaygroundImageTask(task *model.Task, reason string, status int, userID int, username string, role int, userGroup string, usingGroup string, tokenName string) bool {
	if task == nil {
		return false
	}
	if latest, exists, err := model.GetByOnlyTaskId(task.TaskID); err == nil && exists && latest != nil {
		task = latest
	}
	var payload playgroundImageTaskPayload
	_ = task.GetData(&payload)
	if !canRetryPlaygroundImageTaskFailure(&payload, task.Quota, reason, status) {
		return false
	}
	if _, err := os.Stat(payload.RequestFile); err != nil {
		return false
	}
	maxRetries := playgroundImageTaskRetryTimes()
	retryCount := payload.RetryCount + 1
	delay := playgroundImageTaskRetryDelay(retryCount)
	nowTime := time.Now()
	ensurePlaygroundImageTaskDeadline(&payload, task.SubmitTime, nowTime)
	if !playgroundImageTaskRetryFitsDeadline(&payload, nowTime, delay) {
		return false
	}
	now := nowTime.Unix()
	payload.RetryCount = retryCount
	payload.MaxRetries = maxRetries
	payload.NextRetryAt = now + int64(delay/time.Second)
	payload.LastRetryReason = truncatePlaygroundText(strings.TrimSpace(sanitizePlaygroundImageTaskFailure(reason)), 1000)
	payload.Error = payload.LastRetryReason

	fromStatus := task.Status
	task.Status = model.TaskStatusSubmitted
	task.Progress = "10%"
	task.StartTime = 0
	task.FinishTime = 0
	task.FailReason = ""
	task.SetData(payload)
	won, err := task.UpdateWithStatus(fromStatus)
	if err != nil {
		logger.LogError(nil, fmt.Sprintf("failed to requeue playground image task %s: %s", task.TaskID, err.Error()))
		return false
	}
	if !won {
		return true
	}

	common.SysLog(fmt.Sprintf(
		"requeued playground image task %s after retryable failure (attempt %d/%d, delay %s): %s",
		task.TaskID,
		retryCount,
		maxRetries,
		delay.String(),
		common.LocalLogPreview(payload.LastRetryReason),
	))
	gopool.Go(func() {
		time.Sleep(delay)
		runPlaygroundImageTask(task.TaskID, userID, username, role, userGroup, usingGroup, tokenName)
	})
	return true
}

func canRetryPlaygroundImageTaskFailure(payload *playgroundImageTaskPayload, taskQuota int, reason string, status int) bool {
	if payload == nil || strings.TrimSpace(payload.RequestFile) == "" {
		return false
	}
	if dto.IsQunaImageModel(payload.Model) || payload.ActualQuota > 0 || taskQuota > 0 {
		return false
	}
	maxRetries := playgroundImageTaskRetryTimes()
	if maxRetries <= 0 || payload.RetryCount >= maxRetries {
		return false
	}
	return shouldRetryPlaygroundImageTaskFailure(reason, status)
}

func playgroundImageTaskRetryTimes() int {
	retryTimes := common.GetEnvOrDefault("PLAYGROUND_IMAGE_TASK_RETRY_TIMES", playgroundImageTaskDefaultRetryTimes)
	if retryTimes < 0 {
		return 0
	}
	if retryTimes > playgroundImageTaskMaxRetryTimes {
		return playgroundImageTaskMaxRetryTimes
	}
	return retryTimes
}

func playgroundImageTaskRetryDelay(retryCount int) time.Duration {
	baseSeconds := common.GetEnvOrDefault("PLAYGROUND_IMAGE_TASK_RETRY_BASE_DELAY_SECONDS", playgroundImageTaskRetryBaseSeconds)
	if baseSeconds <= 0 {
		baseSeconds = playgroundImageTaskRetryBaseSeconds
	}
	maxSeconds := common.GetEnvOrDefault("PLAYGROUND_IMAGE_TASK_RETRY_MAX_DELAY_SECONDS", playgroundImageTaskRetryMaxSeconds)
	if maxSeconds <= 0 {
		maxSeconds = playgroundImageTaskRetryMaxSeconds
	}
	if retryCount < 1 {
		retryCount = 1
	}
	delaySeconds := baseSeconds
	for i := 1; i < retryCount; i++ {
		delaySeconds *= 2
		if delaySeconds >= maxSeconds {
			delaySeconds = maxSeconds
			break
		}
	}
	return time.Duration(delaySeconds) * time.Second
}

func playgroundImageTaskDeadlineDuration() time.Duration {
	seconds := common.GetEnvOrDefault("PLAYGROUND_IMAGE_TASK_DEADLINE_SECONDS", playgroundImageTaskDeadlineSeconds)
	if seconds < playgroundImageTaskMinDeadlineSeconds {
		seconds = playgroundImageTaskMinDeadlineSeconds
	}
	if seconds > playgroundImageTaskDeadlineSeconds {
		seconds = playgroundImageTaskDeadlineSeconds
	}
	return time.Duration(seconds) * time.Second
}

func playgroundImageTaskWatchdogInterval() time.Duration {
	seconds := common.GetEnvOrDefault("PLAYGROUND_IMAGE_TASK_WATCHDOG_SECONDS", playgroundImageTaskWatchdogSeconds)
	if seconds < 5 {
		seconds = 5
	}
	if seconds > 60 {
		seconds = 60
	}
	return time.Duration(seconds) * time.Second
}

func playgroundImageTaskInitialGracePeriod() time.Duration {
	seconds := common.GetEnvOrDefault("PLAYGROUND_IMAGE_TASK_INITIAL_GRACE_SECONDS", playgroundImageTaskInitialGraceSeconds)
	if seconds < 5 {
		seconds = 5
	}
	if seconds > 5*60 {
		seconds = 5 * 60
	}
	return time.Duration(seconds) * time.Second
}

func ensurePlaygroundImageTaskDeadline(payload *playgroundImageTaskPayload, submitTime int64, now time.Time) bool {
	if payload == nil || payload.DeadlineAt > 0 {
		return false
	}
	base := now
	if submitTime > 0 && submitTime <= now.Unix() {
		base = time.Unix(submitTime, 0)
	}
	payload.DeadlineAt = base.Add(playgroundImageTaskDeadlineDuration()).Unix()
	return true
}

func playgroundImageTaskAttemptTimeout(payload *playgroundImageTaskPayload, now time.Time) (time.Duration, bool) {
	if payload == nil || payload.DeadlineAt <= 0 {
		return 0, false
	}
	remaining := time.Unix(payload.DeadlineAt, 0).Sub(now)
	if remaining <= 0 {
		return 0, false
	}
	if remaining > 10*time.Minute {
		remaining = 10 * time.Minute
	}
	return remaining, true
}

func playgroundImageTaskRetryFitsDeadline(payload *playgroundImageTaskPayload, now time.Time, delay time.Duration) bool {
	if payload == nil || payload.DeadlineAt <= 0 || delay < 0 {
		return false
	}
	return now.Add(delay).Before(time.Unix(payload.DeadlineAt, 0))
}

func shouldRetryPlaygroundImageTaskFailure(reason string, status int) bool {
	normalized := strings.ToLower(strings.TrimSpace(reason))
	if normalized != "" {
		if isTransientPlaygroundImageProviderRoutingFailure(normalized) {
			return true
		}
		if playgroundImageTaskFailureHasAny(normalized,
			"content policy",
			"content_policy",
			"moderation",
			"safety",
			"抱歉，我不能",
			"不支持",
			"not supported",
			"application not found",
			"invalid image",
			"invalid request",
			"bad request",
			"prompt is too long",
			"payload missing",
			"payload unavailable",
			"quota insufficient",
			"quota is not enough",
			"额度不足",
			"余额不足",
			"未配置订阅",
			"subscription quota insufficient",
			"subscription monthly quota insufficient",
			"token quota",
			"user quota",
		) {
			return false
		}
		if playgroundImageTaskFailureHasAny(normalized,
			"subscription concurrency limit exceeded",
			"concurrency limit",
			"server busy",
			"too many requests",
			"rate limit",
			"context deadline exceeded",
			"deadline exceeded",
			"i/o timeout",
			"timeout",
			"timed out",
			"gateway timeout",
			"proxy read timeout",
			"temporarily unavailable",
			"try again later",
			"no available channel",
			"no available channels",
			"备用渠道暂不可用",
			"可用渠道不存在",
			"可用渠道失败",
			"模型服务暂时不可用",
		) {
			return true
		}
	}
	switch status {
	case http.StatusRequestTimeout, http.StatusTooManyRequests, http.StatusBadGateway, http.StatusServiceUnavailable, http.StatusGatewayTimeout, 524:
		return true
	default:
		return status >= 500 && status < 600
	}
}

func isTransientPlaygroundImageProviderRoutingFailure(reason string) bool {
	normalized := strings.ToLower(strings.TrimSpace(reason))
	if normalized == "" {
		return false
	}
	if playgroundImageTaskFailureHasAny(normalized,
		"no available compatible accounts",
		"model is not available",
		"model is unavailable",
		"model not available",
		"model currently unavailable",
		"service unavailable",
		"not supported model for image generation, only imagen models are supported",
		"upstream rate limit exceeded",
	) {
		return true
	}
	return strings.Contains(normalized, "status_code=403") &&
		strings.Contains(normalized, "预扣费额度失败")
}

func playgroundImageTaskFailureHasAny(value string, needles ...string) bool {
	for _, needle := range needles {
		if strings.Contains(value, needle) {
			return true
		}
	}
	return false
}

func seedPlaygroundImageTaskContext(ginCtx *gin.Context, userID int, username string, role int, userGroup string, usingGroup string, tokenName string, payload *playgroundImageTaskPayload, taskID string, bodyBytes []byte, capture *playgroundImageTaskResultCapture) {
	requestID := ""
	if payload != nil {
		requestID = payload.RequestID
		if payload.TokenName != "" {
			tokenName = payload.TokenName
		}
		if service.IsInternalImageModelAllowedByPublicAlias(payload.Model, payload.DisplayModel) {
			middleware.SetPublicImageModelAlias(ginCtx, payload.DisplayModel)
		}
	}
	ginCtx.Set(common.RequestIdKey, requestID)
	ginCtx.Set("id", userID)
	ginCtx.Set("username", username)
	ginCtx.Set("role", role)
	ginCtx.Set("group", userGroup)
	ginCtx.Set("user_group", userGroup)
	ginCtx.Set("token_name", tokenName)
	ginCtx.Set("use_access_token", false)
	ginCtx.Set("playground_image_async_worker", true)
	ginCtx.Set("playground_image_task_id", taskID)
	ginCtx.Set(playgroundImageTaskResultCaptureKey, capture)
	if userCache, err := model.GetUserCache(userID); err == nil && userCache != nil {
		userCache.WriteContext(ginCtx)
	}
	common.SetContextKey(ginCtx, constant.ContextKeyUserGroup, userGroup)
	common.SetContextKey(ginCtx, constant.ContextKeyUsingGroup, usingGroup)
	if payload != nil && payload.UseAPIToken && payload.TokenID > 0 {
		token, err := model.GetTokenById(payload.TokenID)
		if err != nil {
			ginCtx.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": gin.H{"message": "image task token unavailable"}})
			return
		}
		if err := middleware.SetupContextForToken(ginCtx, token); err != nil {
			ginCtx.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": gin.H{"message": err.Error()}})
			return
		}
		tokenName = token.Name
	} else if payload != nil && model.IsImageBenefitTokenName(payload.TokenName) && payload.TokenID > 0 {
		token, err := model.GetTokenById(payload.TokenID)
		if err != nil {
			ginCtx.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": gin.H{"message": "image benefit token unavailable"}})
			return
		}
		if !model.IsActiveImageBenefitToken(token, model.ImageBenefitModelName) {
			ginCtx.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": gin.H{"message": "image benefit token expired or exhausted"}})
			return
		}
		if err := middleware.SetupContextForToken(ginCtx, token); err != nil {
			ginCtx.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": gin.H{"message": err.Error()}})
			return
		}
		tokenName = token.Name
	} else {
		tempToken := &model.Token{
			UserId: userID,
			Name:   fmt.Sprintf("playground-%s", usingGroup),
			Group:  usingGroup,
		}
		if err := middleware.SetupContextForToken(ginCtx, tempToken); err != nil {
			ginCtx.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": gin.H{"message": err.Error()}})
			return
		}
	}
	ginCtx.Set("token_name", tokenName)
	common.SetContextKey(ginCtx, constant.ContextKeyUserGroup, userGroup)
	common.SetContextKey(ginCtx, constant.ContextKeyUsingGroup, usingGroup)
	storage, err := common.CreateBodyStorage(bodyBytes)
	if err != nil {
		ginCtx.AbortWithStatusJSON(http.StatusInternalServerError, gin.H{"error": gin.H{"message": "failed to prepare image task body"}})
		return
	}
	ginCtx.Set(common.KeyBodyStorage, storage)
	ginCtx.Set(playgroundImageAsyncBillingCaptureKey, func(actualQuota int, info *relaycommon.RelayInfo) {
		capture.Quota = actualQuota
		capturePlaygroundImageTaskBilling(taskID, actualQuota, info)
	})
	ginCtx.Set(relaypkg.PlaygroundImageResponseCaptureKey, func(_ *dto.ImageRequest, usage *dto.Usage) {
		capture.Usage = usage
	})
}

func recordPlaygroundImageTaskChannelError(c *gin.Context, channelID int, err *types.NewAPIError) {
	if c == nil || err == nil || !c.GetBool("playground_image_async_worker") {
		return
	}
	value, exists := c.Get(playgroundImageTaskResultCaptureKey)
	if !exists {
		return
	}
	capture, ok := value.(*playgroundImageTaskResultCapture)
	if !ok || capture == nil {
		return
	}
	reason := sanitizePlaygroundImageTaskFailure(err.MaskSensitiveErrorWithStatusCode())
	if reason == "" || isGenericPlaygroundImageTaskFailureReason(reason) {
		return
	}
	capture.LastFailureReason = reason
	if channelID > 0 {
		capture.LastFailureChannelID = channelID
	}
}

func applyPlaygroundImageTaskFailureCapture(task *model.Task, capture *playgroundImageTaskResultCapture) {
	if task == nil || capture == nil || capture.LastFailureChannelID <= 0 || task.ChannelId > 0 {
		return
	}
	task.ChannelId = capture.LastFailureChannelID
}

func recordPlaygroundImageTaskAttempt(task *model.Task, payload *playgroundImageTaskPayload, relayCtx *gin.Context, capture *playgroundImageTaskResultCapture, status int, reason string) {
	if task == nil || payload == nil {
		return
	}
	applyPlaygroundImageTaskFailureCapture(task, capture)
	if relayCtx != nil {
		for _, raw := range relayCtx.GetStringSlice("use_channel") {
			channelID, err := strconv.Atoi(strings.TrimSpace(raw))
			if err == nil && channelID > 0 {
				payload.AttemptedChannels = append(payload.AttemptedChannels, channelID)
			}
		}
	}
	if capture != nil && capture.LastFailureChannelID > 0 && (len(payload.AttemptedChannels) == 0 || payload.AttemptedChannels[len(payload.AttemptedChannels)-1] != capture.LastFailureChannelID) {
		payload.AttemptedChannels = append(payload.AttemptedChannels, capture.LastFailureChannelID)
	}
	payload.LastStatusCode = status
	payload.LastFailureKind = classifyPlaygroundImageTaskFailure(reason, status)
	task.SetData(*payload)
	update := model.DB.Model(&model.Task{}).Where("id = ? AND status = ?", task.ID, task.Status).
		Updates(map[string]any{"data": task.Data})
	if update.Error != nil {
		common.SysError(fmt.Sprintf("failed to persist playground image task %s attempt metadata: %s", task.TaskID, update.Error.Error()))
		return
	}
	if update.RowsAffected == 1 {
		markPlaygroundImageTaskLogRetrying(task, payload)
	}
}

func classifyPlaygroundImageTaskFailure(reason string, status int) string {
	lower := strings.ToLower(strings.TrimSpace(reason))
	switch {
	case playgroundFailureContainsAny(lower, "precharge", "预扣费额度失败"):
		return "billing_precharge"
	case playgroundFailureContainsAny(lower, "insufficient balance", "insufficient quota", "余额不足", "账户余额", "upstream credit"):
		return "upstream_credit"
	case playgroundFailureContainsAny(lower, "prompt_blocked", "content_policy", "content policy", "moderation", "safety", "安全审核", "安全策略"):
		return "content_safety"
	case playgroundFailureContainsAny(lower, "timeout", "timed out", "deadline exceeded", "context deadline", "gateway time"):
		return "timeout"
	case playgroundFailureContainsAny(lower, "without a usable", "no usable image", "images[].image_url", "empty response", "empty result"):
		return "response_contract"
	case status >= http.StatusInternalServerError:
		return "upstream_5xx"
	case status >= http.StatusBadRequest:
		return "upstream_4xx"
	default:
		return "relay_error"
	}
}

func applyPlaygroundImageTaskAttemptMetadata(other map[string]interface{}, payload *playgroundImageTaskPayload) {
	if other == nil || payload == nil {
		return
	}
	adminInfo, _ := other["admin_info"].(map[string]interface{})
	if adminInfo == nil {
		adminInfo = map[string]interface{}{}
	}
	if len(payload.AttemptedChannels) > 0 {
		adminInfo["use_channel"] = append([]int(nil), payload.AttemptedChannels...)
	}
	adminInfo["relay_attempt_count"] = len(payload.AttemptedChannels)
	adminInfo["task_retry_count"] = payload.RetryCount
	adminInfo["task_attempt_index"] = payload.RetryCount + 1
	if payload.LastStatusCode > 0 {
		adminInfo["last_status_code"] = payload.LastStatusCode
	}
	if payload.LastFailureKind != "" {
		adminInfo["failure_kind"] = payload.LastFailureKind
	}
	other["admin_info"] = adminInfo
}

func markPlaygroundImageTaskLogRetrying(task *model.Task, payload *playgroundImageTaskPayload) {
	if task == nil || payload == nil || payload.RequestID == "" || model.LOG_DB == nil {
		return
	}
	var existing model.Log
	err := model.LOG_DB.Where("user_id = ? AND request_id = ? AND type = ?", task.UserId, payload.RequestID, model.LogTypeConsume).
		Order("id asc").
		First(&existing).Error
	if err != nil {
		return
	}
	other, _ := common.StrToMap(existing.Other)
	if other == nil {
		other = map[string]interface{}{}
	}
	other["request_phase"] = "retrying"
	other["task_status"] = string(task.Status)
	applyPlaygroundImageTaskAttemptMetadata(other, payload)
	if err := model.LOG_DB.Model(&model.Log{}).Where("id = ?", existing.Id).Update("other", common.MapToJsonStr(other)).Error; err != nil {
		common.SysError("failed to update playground image task retry log: " + err.Error())
	}
}

func capturePlaygroundImageTaskBilling(taskID string, actualQuota int, info *relaycommon.RelayInfo) {
	task, exists, err := model.GetByOnlyTaskId(taskID)
	if err != nil || !exists || task == nil {
		return
	}
	if info == nil || !service.UsesDeliveryBasedImageBilling(info.OriginModelName) {
		task.Quota = actualQuota
	}
	if info != nil {
		task.ChannelId = info.ChannelId
		task.Group = truncatePlaygroundText(info.UsingGroup, 50)
		task.PrivateData.BillingSource = info.BillingSource
		task.PrivateData.SubscriptionId = info.SubscriptionId
		if !service.UsesDeliveryBasedImageBilling(info.OriginModelName) {
			task.PrivateData.TokenId = info.TokenId
		}
		task.PrivateData.BillingContext = &model.TaskBillingContext{
			ModelPrice:      info.PriceData.ModelPrice,
			GroupRatio:      info.PriceData.GroupRatioInfo.GroupRatio,
			ModelRatio:      info.PriceData.ModelRatio,
			OtherRatios:     info.PriceData.OtherRatios(),
			OriginModelName: info.OriginModelName,
			PerCallBilling:  info.PriceData.UsePrice,
		}
		if info.UpstreamModelName != "" {
			task.Properties.UpstreamModelName = info.UpstreamModelName
		}
	}
	payload := playgroundImageTaskPayload{}
	_ = task.GetData(&payload)
	payload.ActualQuota = actualQuota
	task.SetData(payload)
	_, _ = task.UpdateWithStatus(model.TaskStatusInProgress)
}

func cacheFirstPlaygroundImageTaskResult(c *gin.Context, task *model.Task, payload *playgroundImageTaskPayload, response *dto.ImageResponse) (*playgroundMediaItem, error) {
	if response == nil || len(response.Data) == 0 {
		return nil, errors.New("image task returned no image")
	}
	return cachePlaygroundImageTaskData(c, task, payload, response.Data[0])
}

func cachePlaygroundImageTaskData(c *gin.Context, task *model.Task, payload *playgroundImageTaskPayload, first dto.ImageData) (*playgroundMediaItem, error) {
	metadata := map[string]interface{}{}
	if payload.Metadata != nil {
		for k, v := range payload.Metadata {
			metadata[k] = v
		}
	}
	metadata["task_id"] = task.TaskID
	metadata["request_id"] = payload.RequestID
	req := playgroundMediaCacheRequest{
		URL:           strings.TrimSpace(first.Url),
		Kind:          "image",
		Prompt:        payload.Prompt,
		Model:         playgroundImageTaskDisplayModel(task, payload),
		Workflow:      payload.Workflow,
		RevisedPrompt: first.RevisedPrompt,
		Metadata:      metadata,
	}
	encoded := strings.TrimSpace(first.B64Json)
	if encoded != "" {
		// Prefer the delivered bytes over an optional, short-lived result URL.
		if dto.IsNanoBanana3Model(payload.Model) || payload.Model == dto.Flux31Model || dto.IsQunaImageModel(payload.Model) {
			// Stream the validated image to its final cache file. Constructing a
			// data URL for an 8K PNG would copy the entire base64 image again.
			ext := ".png"
			if strings.HasPrefix(encoded, "/9j/") {
				ext = ".jpg"
			}
			limit := int64(common.GetEnvOrDefault("PLAYGROUND_MEDIA_MAX_MB", 256)) * 1024 * 1024
			req.URL = ""
			return writePlaygroundMedia(c, req, base64.NewDecoder(base64.StdEncoding, strings.NewReader(encoded)), ext, limit)
		}
		req.URL = "data:image/png;base64," + encoded
	}
	if req.URL == "" {
		return nil, errors.New("image task returned no image url")
	}
	return cachePlaygroundMediaResult(c, req, payload.Model == dto.Seedream55Model)
}

func markPlaygroundImageTaskSuccess(task *model.Task, item *playgroundMediaItem, payload *playgroundImageTaskPayload, status int, actualQuota int) {
	if task == nil || item == nil || payload == nil {
		return
	}
	now := time.Now().Unix()
	fromStatus := task.Status
	task.Status = model.TaskStatusSuccess
	task.Progress = "100%"
	task.FinishTime = now
	task.FailReason = ""
	task.PrivateData.ResultURL = item.URL
	payload.CachedURL = item.URL
	payload.Item = item
	payload.OriginalStatus = status
	payload.NextRetryAt = 0
	requestFile := payload.RequestFile
	payload.RequestFile = ""
	if actualQuota > 0 {
		payload.ActualQuota = actualQuota
		if service.UsesDeliveryBasedImageBilling(payload.Model) {
			service.PrepareDeliveredImageBilling(task, actualQuota)
		} else {
			task.Quota = actualQuota
		}
	}
	task.SetData(payload)
	won, err := task.UpdateWithStatus(fromStatus)
	if err != nil {
		logger.LogError(nil, fmt.Sprintf("failed to complete playground image task %s: %s", task.TaskID, err.Error()))
	}
	if !won {
		return
	}
	if task.PrivateData.BillingAdjustment != nil {
		if err := service.ReconcileTaskBillingAdjustment(task.ID); err != nil {
			common.SysError("image task billing adjustment pending: " + err.Error())
		} else {
			task.Quota = actualQuota
		}
	}
	extra := map[string]interface{}{}
	if actualQuota > 0 {
		extra["actual_quota"] = actualQuota
	}
	if service.UsesDeliveryBasedImageBilling(payload.Model) && task.Quota != actualQuota {
		delete(extra, "actual_quota")
		extra["billing_settlement"] = "image_delivery_pending"
	} else if service.UsesDeliveryBasedImageBilling(payload.Model) {
		extra["billing_settlement"] = "image_delivery_settled"
		extra["charged_quota"] = task.Quota
	}
	if task.ChannelId > 0 {
		extra["channel_id"] = task.ChannelId
	}
	if task.StartTime > 0 && task.FinishTime >= task.StartTime {
		extra["use_time"] = int(task.FinishTime - task.StartTime)
	}
	if displayModel := playgroundImageTaskDisplayModel(task, payload); displayModel != "" {
		extra["model_name"] = displayModel
	}
	logErr := model.UpdatePlaygroundImageTaskConsumeLogResult(task.UserId, payload.RequestID, task.TaskID, item.URL, task.FinishTime, string(model.TaskStatusSuccess), extra)
	if logErr != nil {
		common.SysError("failed to update playground image task result log: " + logErr.Error())
	}
	if won {
		cleanupPlaygroundImageTaskRequest(requestFile)
	}
}

func updatePlaygroundImageRecoveryTaskReady(task *model.Task, url string, item *playgroundMediaItem) {
	if task == nil {
		return
	}
	var payload playgroundImageTaskPayload
	_ = task.GetData(&payload)
	if item == nil {
		url = strings.TrimSpace(url)
		if url == "" {
			return
		}
		item = &playgroundMediaItem{
			ID:          task.TaskID,
			Kind:        "image",
			URL:         url,
			DisplayURL:  url,
			CachedURL:   url,
			Filename:    filepath.Base(url),
			Prompt:      payload.Prompt,
			Model:       playgroundImageTaskDisplayModel(task, &payload),
			Workflow:    payload.Workflow,
			Status:      "ready",
			CacheStatus: "cached",
			CreatedAt:   time.Now().Format(time.RFC3339),
			ExpiresAt:   time.Now().Add(playgroundMediaRetentionDuration()).Format(time.RFC3339),
		}
	}
	if item.URL == "" {
		item.URL = strings.TrimSpace(url)
	}
	if item.DisplayURL == "" {
		item.DisplayURL = item.URL
	}
	if item.CachedURL == "" {
		item.CachedURL = item.URL
	}
	markPlaygroundImageTaskSuccess(task, item, &payload, http.StatusOK, task.Quota)
}

func markPlaygroundImageTaskFailure(task *model.Task, reason string) {
	if task == nil {
		return
	}
	capturedChannelID := task.ChannelId
	if latest, exists, err := model.GetByOnlyTaskId(task.TaskID); err == nil && exists && latest != nil {
		if latest.ChannelId == 0 && capturedChannelID > 0 {
			latest.ChannelId = capturedChannelID
		}
		task = latest
	}
	if task.Status == model.TaskStatusSuccess || task.Status == model.TaskStatusFailure || task.Status == model.TaskStatusUnknown {
		return
	}
	if _, err := failPlaygroundImageTask(task, reason); err != nil {
		common.SysError(fmt.Sprintf("failed to fail playground image task %s: %s", task.TaskID, err.Error()))
	}
}

func failPlaygroundImageTask(task *model.Task, reason string) (bool, error) {
	reason = truncatePlaygroundText(strings.TrimSpace(sanitizePlaygroundImageTaskFailure(reason)), 1000)
	if reason == "" {
		reason = "image task failed"
	}
	fromStatus := task.Status
	task.Status = model.TaskStatusFailure
	task.Progress = "100%"
	task.FinishTime = time.Now().Unix()
	task.FailReason = reason
	var payload playgroundImageTaskPayload
	_ = task.GetData(&payload)
	payload.Error = reason
	payload.NextRetryAt = 0
	if payload.LastFailureKind == "" {
		payload.LastFailureKind = classifyPlaygroundImageTaskFailure(reason, payload.LastStatusCode)
	}
	requestFile := payload.RequestFile
	payload.RequestFile = ""
	task.SetData(payload)
	service.PrepareTaskBillingAdjustment(task, 0, reason)
	won, err := task.UpdateWithStatus(fromStatus)
	if err != nil || !won {
		return false, err
	}
	markPlaygroundImageTaskLogFailure(task, &payload, reason)
	cleanupPlaygroundImageTaskRequest(requestFile)
	if task.PrivateData.BillingAdjustment != nil {
		if err := service.ReconcileTaskBillingAdjustment(task.ID); err != nil {
			common.SysError("image task refund pending: " + err.Error())
		}
	}
	return true, nil
}

func sanitizePlaygroundImageTaskFailure(reason string) string {
	trimmed := strings.TrimSpace(reason)
	if trimmed == "" {
		return ""
	}
	if isTransientPlaygroundImageProviderRoutingFailure(trimmed) {
		return "模型服务暂时不可用，请稍后重试。"
	}
	if looksLikeUpstreamImageBalanceError(trimmed) {
		return "模型服务暂时不可用，请稍后重试。"
	}
	if publicReason := sanitizePlaygroundImageTaskPublicReason(trimmed); publicReason != "" {
		return publicReason
	}
	lower := strings.ToLower(trimmed)
	sensitiveMarkers := []string{
		"upstream",
		"channel",
		"ccapi",
		"dragtokens",
		"geek2api",
		"moonapix",
		"smile-ai-studio",
		"渠道",
		"供应商",
		"request id",
		"request_id",
		"api key",
		"apikey",
		"sk-",
		"bearer",
		"token",
		"secret",
		"password",
		"status_code",
	}
	for _, marker := range sensitiveMarkers {
		if strings.Contains(lower, marker) {
			return "模型服务暂时无法处理该请求，请稍后重试或调整参数"
		}
	}
	return trimmed
}

func sanitizePlaygroundImageTaskPublicReason(reason string) string {
	cleaned := strings.TrimSpace(common.MaskSensitiveInfo(reason))
	if cleaned == "" {
		return ""
	}
	cleaned = playgroundCredentialPattern.ReplaceAllString(cleaned, "[REDACTED]")
	cleaned = playgroundSecretClausePattern.ReplaceAllString(cleaned, "")
	cleaned = playgroundStatusCodePrefixPattern.ReplaceAllString(cleaned, "")
	cleaned = playgroundRequestIDPattern.ReplaceAllString(cleaned, "")
	cleaned = playgroundInternalPrefixPattern.ReplaceAllString(cleaned, "")
	cleaned = playgroundInternalClausePattern.ReplaceAllString(cleaned, "")
	cleaned = strings.TrimSpace(strings.Trim(cleaned, " ,，;；.。"))
	if cleaned == "" {
		return ""
	}
	if strings.Contains(cleaned, "[REDACTED]") {
		return ""
	}
	lower := strings.ToLower(cleaned)
	for _, marker := range []string{"api key", "apikey", "bearer", "token", "secret", "password", "sk-", "ccapi", "dragtokens", "geek2api", "moonapix", "smile-ai-studio"} {
		if strings.Contains(lower, marker) {
			return ""
		}
	}
	if isGenericPlaygroundImageTaskFailureReason(cleaned) {
		return ""
	}
	return cleaned
}

func publicPlaygroundTaskFailureReason(reason string) string {
	const fallback = "本次生成暂时未完成，请稍后重试或切换模型。"
	cleaned := truncatePlaygroundText(strings.TrimSpace(sanitizePlaygroundImageTaskFailure(reason)), 500)
	classificationSource := strings.ToLower(reason + " " + cleaned)
	if isTransientPlaygroundImageProviderRoutingFailure(classificationSource) {
		return "模型服务暂时不可用，请稍后重试。"
	}
	if strings.HasPrefix(cleaned, "抱歉，我不能帮你生成") || playgroundFailureContainsAny(classificationSource,
		"prompt_blocked", "content_policy", "content policy", "content moderation",
		"moderation", "safety", "不能帮你生成", "审核未通过", "安全审核", "安全策略", "敏感内容", "违规内容",
	) {
		return "提示词或参考图被安全策略拒绝，请调整内容后重试。"
	}
	if playgroundFailureContainsAny(classificationSource,
		"no access", "access denied", "permission denied", "unauthorized", "forbidden", "not allowed",
	) {
		return "当前账号暂未开通该模型，请联系管理员或切换模型。"
	}
	if playgroundFailureContainsAny(classificationSource,
		"unsupported", "not supported", "invalid parameter", "invalid argument", "invalid request",
		"resolution", "aspect ratio", "duration", "reference image", "reference video", "mime type",
	) {
		return "当前参数不符合所选模型要求，请检查尺寸、数量和参考素材后重试。"
	}
	if playgroundFailureContainsAny(classificationSource,
		"timeout", "timed out", "deadline exceeded", "proxy read timeout", "gateway time",
	) {
		return "本次生成等待时间过长，请稍后刷新媒体工坊查看结果；如果没有结果，再降低分辨率或重试。"
	}
	if playgroundFailureContainsAny(classificationSource,
		"rate limit", "too many requests", "concurrency", "overloaded", "server busy",
	) {
		return "模型服务暂时不可用，请稍后重试。"
	}
	if playgroundFailureContainsAny(classificationSource,
		"insufficient balance", "insufficient quota", "balance", "quota", "余额", "额度", "充值",
	) {
		return "模型服务暂时不可用，请稍后重试。"
	}
	if playgroundFailureContainsAny(classificationSource,
		"application not found", "no available channel", "no channel", "service unavailable",
		"temporarily unavailable", "connection refused", "connection reset",
	) {
		return "模型服务暂时不可用，请稍后重试。"
	}
	if playgroundFailureContainsAny(classificationSource,
		"returned no", "without a usable", "no image", "no video", "empty response", "empty result",
	) {
		return fallback
	}
	return fallback
}

func playgroundFailureContainsAny(value string, markers ...string) bool {
	for _, marker := range markers {
		if strings.Contains(value, marker) {
			return true
		}
	}
	return false
}

func resolvePlaygroundImageTaskFailureReason(capture *playgroundImageTaskResultCapture, userID int, requestID string, body []byte, status int) string {
	if capture != nil {
		reason := strings.TrimSpace(capture.LastFailureReason)
		if reason != "" && !isGenericPlaygroundImageTaskFailureReason(reason) {
			return reason
		}
	}
	if reason := latestPlaygroundImageTaskRelayErrorReason(userID, requestID); reason != "" {
		return reason
	}
	return sanitizePlaygroundImageTaskFailure(extractPlaygroundImageTaskError(body, status))
}

func latestPlaygroundImageTaskRelayErrorReason(userID int, requestID string) string {
	requestID = strings.TrimSpace(requestID)
	if userID == 0 || requestID == "" || model.LOG_DB == nil {
		return ""
	}
	var logs []model.Log
	err := model.LOG_DB.Where("user_id = ? AND request_id = ? AND type = ?", userID, requestID, model.LogTypeError).
		Order("id desc").
		Limit(5).
		Find(&logs).Error
	if err != nil {
		return ""
	}
	for _, log := range logs {
		reason := sanitizePlaygroundImageTaskFailure(log.Content)
		if reason != "" && !isGenericPlaygroundImageTaskFailureReason(reason) {
			return reason
		}
	}
	return ""
}

func isGenericPlaygroundImageTaskFailureReason(reason string) bool {
	normalized := strings.TrimSpace(reason)
	if normalized == "" {
		return true
	}
	switch normalized {
	case "模型服务暂时无法处理该请求，请稍后重试或调整参数",
		"请求参数有误，请检查后重试。",
		"模型服务暂时不可用，请稍后重试。",
		"image task failed",
		"request failed",
		"request failed with",
		"with":
		return true
	}
	return false
}

func markPlaygroundImageTaskLogFailure(task *model.Task, payload *playgroundImageTaskPayload, reason string) {
	if task == nil || payload == nil || payload.RequestID == "" || model.LOG_DB == nil {
		return
	}
	var existing model.Log
	err := model.LOG_DB.Where("user_id = ? AND request_id = ? AND type = ?", task.UserId, payload.RequestID, model.LogTypeConsume).
		Order("id asc").
		First(&existing).Error
	if err != nil {
		return
	}
	other, _ := common.StrToMap(existing.Other)
	if other == nil {
		other = map[string]interface{}{}
	}
	failureChannelID := task.ChannelId
	if failureChannelID == 0 {
		failureChannelID = existing.ChannelId
	}
	if failureChannelID == 0 {
		failureChannelID = intFromPlaygroundLogValue(other["channel_id"])
	}
	if failureChannelID == 0 {
		failureChannelID = latestPlaygroundImageTaskRequestChannelID(task.UserId, payload.RequestID)
	}
	other["task_id"] = task.TaskID
	other["request_id"] = payload.RequestID
	other["request_phase"] = "failed"
	other["task_status"] = string(model.TaskStatusFailure)
	other["playground_image_task"] = true
	other["media_kind"] = "image"
	other["failure_kind"] = payload.LastFailureKind
	if other["failure_kind"] == "" {
		other["failure_kind"] = "media_task_failed"
	}
	other["task_failure_kind"] = "media_task_failed"
	other["final_log_type"] = "error"
	other["refund_reason"] = "media_task_failed"
	other["billing_settlement"] = "preconsume_refund_task_failed"
	other["finish_time"] = task.FinishTime
	other["fail_reason"] = reason
	other["result_url"] = ""
	other["image_url"] = ""
	other["cached_url"] = ""
	applyPlaygroundImageTaskAttemptMetadata(other, payload)
	if payload.LastStatusCode > 0 {
		other["final_status_code"] = payload.LastStatusCode
	}
	if failureChannelID > 0 {
		other["channel_id"] = failureChannelID
	}
	if task.Group != "" {
		other["group"] = task.Group
	}
	if task.Quota > 0 {
		other["pre_refund_quota"] = task.Quota
	}
	useTime := 0
	if task.StartTime > 0 && task.FinishTime >= task.StartTime {
		useTime = int(task.FinishTime - task.StartTime)
	}
	other["use_time"] = useTime
	content := "媒体工坊图片任务失败"
	if reason != "" {
		content += "，" + reason
	}
	if err := model.LOG_DB.Model(&model.Log{}).Where("id = ?", existing.Id).Updates(map[string]interface{}{
		"content":    truncatePlaygroundText(content, 1000),
		"type":       model.LogTypeError,
		"quota":      0,
		"channel_id": failureChannelID,
		"use_time":   useTime,
		"other":      common.MapToJsonStr(other),
	}).Error; err != nil {
		common.SysError("failed to update playground image task failure log: " + err.Error())
	}
}

func latestPlaygroundImageTaskRequestChannelID(userID int, requestID string) int {
	requestID = strings.TrimSpace(requestID)
	if userID == 0 || requestID == "" || model.LOG_DB == nil {
		return 0
	}
	var log model.Log
	err := model.LOG_DB.Where("user_id = ? AND request_id = ? AND channel_id > 0", userID, requestID).
		Order("id desc").
		First(&log).Error
	if err != nil {
		return 0
	}
	return log.ChannelId
}

func intFromPlaygroundLogValue(value interface{}) int {
	switch typed := value.(type) {
	case int:
		return typed
	case int64:
		return int(typed)
	case float64:
		return int(typed)
	case json.Number:
		parsed, _ := typed.Int64()
		return int(parsed)
	default:
		var parsed int
		if n, err := fmt.Sscanf(fmt.Sprint(value), "%d", &parsed); err == nil && n == 1 {
			return parsed
		}
		return 0
	}
}

func taskToPlaygroundImageTask(task *model.Task) gin.H {
	payload := playgroundImageTaskPayload{}
	_ = task.GetData(&payload)
	displayModel := playgroundImageTaskDisplayModel(task, &payload)
	sanitizePlaygroundImageTaskPayloadForResponse(&payload, displayModel)
	resultURL := ""
	if task.Status == model.TaskStatusSuccess {
		resultURL = strings.TrimSpace(task.GetResultURL())
	}
	publicFailureReason := ""
	if task.Status == model.TaskStatusFailure {
		publicFailureReason = publicPlaygroundTaskFailureReason(task.FailReason)
	} else if task.Status == model.TaskStatusUnknown {
		publicFailureReason = seedreamPendingMessage
	}
	response := gin.H{
		"task_id":        task.TaskID,
		"request_id":     payload.RequestID,
		"status":         task.Status,
		"progress":       task.Progress,
		"submit_time":    task.SubmitTime,
		"start_time":     task.StartTime,
		"finish_time":    task.FinishTime,
		"model":          displayModel,
		"prompt":         task.Properties.Input,
		"action":         task.Action,
		"result_url":     resultURL,
		"fail_reason":    publicFailureReason,
		"public_message": publicFailureReason,
		"quota":          task.Quota,
		"data":           payload,
		"item":           payload.Item,
	}
	if len(payload.Items) > 0 {
		response["items"] = payload.Items
	}
	for key, value := range playgroundImageTaskRetryMetadata(task, &payload, time.Now()) {
		response[key] = value
	}
	return response
}

func taskToOpenAIImageTask(task *model.Task) map[string]interface{} {
	payload := playgroundImageTaskPayload{}
	_ = task.GetData(&payload)
	taskID := task.TaskID
	resultURL := ""
	if task.Status == model.TaskStatusSuccess {
		resultURL = strings.TrimSpace(task.GetResultURL())
	}
	displayModel := playgroundImageTaskDisplayModel(task, &payload)
	sanitizePlaygroundImageTaskPayloadForResponse(&payload, displayModel)
	publicFailureReason := ""
	if task.Status == model.TaskStatusFailure {
		publicFailureReason = publicPlaygroundTaskFailureReason(task.FailReason)
	} else if task.Status == model.TaskStatusUnknown {
		publicFailureReason = seedreamPendingMessage
	}
	response := map[string]interface{}{
		"task_id":        taskID,
		"id":             taskID,
		"status":         string(task.Status),
		"task_status":    string(task.Status),
		"progress":       task.Progress,
		"created":        task.SubmitTime,
		"created_at":     task.SubmitTime,
		"updated_at":     task.FinishTime,
		"model":          displayModel,
		"result_url":     resultURL,
		"fail_reason":    publicFailureReason,
		"message":        publicFailureReason,
		"public_message": publicFailureReason,
		"data": map[string]interface{}{
			"task_id":        taskID,
			"status":         string(task.Status),
			"task_status":    string(task.Status),
			"progress":       task.Progress,
			"result_url":     resultURL,
			"fail_reason":    publicFailureReason,
			"public_message": publicFailureReason,
			"data":           []map[string]interface{}{},
		},
	}
	retryMetadata := playgroundImageTaskRetryMetadata(task, &payload, time.Now())
	for key, value := range retryMetadata {
		response[key] = value
		response["data"].(map[string]interface{})[key] = value
	}
	if resultURL != "" && task.Status == model.TaskStatusSuccess {
		imageData := []map[string]interface{}{
			{
				"url": resultURL,
			},
		}
		if payload.Item != nil && strings.TrimSpace(payload.Item.RevisedPrompt) != "" {
			imageData[0]["revised_prompt"] = payload.Item.RevisedPrompt
		}
		if len(payload.Items) > 0 {
			imageData = make([]map[string]interface{}, 0, len(payload.Items))
			for _, item := range payload.Items {
				data := map[string]interface{}{"url": item.URL}
				if layer, ok := item.Metadata["layer"].(map[string]interface{}); ok {
					for k, v := range layer {
						data[k] = v
					}
				}
				if item.RevisedPrompt != "" {
					data["revised_prompt"] = item.RevisedPrompt
				}
				imageData = append(imageData, data)
			}
		}
		response["data"].(map[string]interface{})["data"] = imageData
		response["data"].(map[string]interface{})["url"] = resultURL
		response["url"] = resultURL
	}
	if payload.Item != nil {
		response["item"] = payload.Item
		response["data"].(map[string]interface{})["item"] = payload.Item
	}
	if payload.Error != "" {
		response["error"] = gin.H{"message": payload.Error}
	}
	return response
}

func playgroundImageTaskRetryMetadata(task *model.Task, payload *playgroundImageTaskPayload, now time.Time) gin.H {
	metadata := gin.H{
		"retrying":            false,
		"retry_count":         0,
		"max_retries":         0,
		"next_retry_at":       int64(0),
		"retry_after_seconds": int64(0),
		"deadline_at":         int64(0),
	}
	if task == nil || payload == nil {
		return metadata
	}
	retryAfter := int64(0)
	if payload.NextRetryAt > now.Unix() {
		retryAfter = payload.NextRetryAt - now.Unix()
	}
	retrying := task.Status == model.TaskStatusSubmitted && payload.RetryCount > 0 && payload.MaxRetries > 0 && payload.RetryCount <= payload.MaxRetries
	if payload.DeadlineAt > 0 && now.Unix() >= payload.DeadlineAt {
		retrying = false
	}
	metadata["retrying"] = retrying
	metadata["retry_count"] = payload.RetryCount
	metadata["max_retries"] = payload.MaxRetries
	metadata["next_retry_at"] = payload.NextRetryAt
	metadata["retry_after_seconds"] = retryAfter
	metadata["deadline_at"] = payload.DeadlineAt
	return metadata
}

func isPlaygroundImageTaskAction(action string) bool {
	return action == constant.TaskActionImageGenerate || action == constant.TaskActionImageEdit
}

func normalizePlaygroundImageTaskPath(value string) string {
	value = strings.TrimSpace(value)
	if value == "" {
		return ""
	}
	if strings.HasPrefix(value, "/v1/images/") {
		return "/pg" + strings.TrimPrefix(value, "/v1")
	}
	if strings.HasPrefix(value, "/pg/images/") {
		return value
	}
	return ""
}

func resolvePlaygroundImageTaskRequestPath(c *gin.Context) string {
	path := ""
	if c != nil {
		path = normalizePlaygroundImageTaskPath(c.Query("endpoint"))
	}
	if path == "" {
		path = "/pg/images/generations"
	}
	if c != nil && c.Request != nil && c.Request.URL != nil {
		if strings.HasSuffix(c.Request.URL.Path, "/edits") {
			path = "/pg/images/edits"
		} else if strings.HasSuffix(c.Request.URL.Path, "/generations") {
			path = "/pg/images/generations"
		}
	}
	return path
}

func persistPlaygroundImageTaskRequest(userID int, taskID string, body []byte) (string, error) {
	root := filepath.Join(playgroundMediaCacheRoot(), "tasks", playgroundMediaUserDirName(userID))
	if err := os.MkdirAll(root, 0o700); err != nil {
		return "", err
	}
	name := filepath.Base(taskID) + ".body"
	if name == ".body" || strings.Contains(name, "..") {
		return "", errors.New("invalid task id")
	}
	fullPath := filepath.Join(root, name)
	cleanRoot := filepath.Clean(root) + string(os.PathSeparator)
	cleanPath := filepath.Clean(fullPath)
	if !strings.HasPrefix(cleanPath, cleanRoot) {
		return "", errors.New("invalid task request path")
	}
	if err := os.WriteFile(cleanPath, body, 0o600); err != nil {
		return "", err
	}
	return cleanPath, nil
}

func cleanupPlaygroundImageTaskRequest(path string) {
	path = strings.TrimSpace(path)
	if path == "" {
		return
	}
	root := filepath.Clean(filepath.Join(playgroundMediaCacheRoot(), "tasks")) + string(os.PathSeparator)
	cleanPath := filepath.Clean(path)
	if !strings.HasPrefix(cleanPath, root) {
		return
	}
	_ = os.Remove(cleanPath)
	_ = os.Remove(cleanPath + ".outputs")
}

func extractPlaygroundImageTaskError(body []byte, status int) string {
	var payload struct {
		Error struct {
			Message string `json:"message"`
		} `json:"error"`
		Message string `json:"message"`
		Success *bool  `json:"success"`
	}
	if len(body) > 0 && json.Unmarshal(body, &payload) == nil {
		if payload.Error.Message != "" {
			return payload.Error.Message
		}
		if payload.Message != "" {
			return payload.Message
		}
	}
	if len(body) > 0 {
		ct := http.DetectContentType(body)
		if _, _, err := mime.ParseMediaType(ct); err == nil {
			return truncatePlaygroundText(string(body), 1000)
		}
	}
	if status > 0 {
		return fmt.Sprintf("image task failed with status %d", status)
	}
	return "image task failed"
}
