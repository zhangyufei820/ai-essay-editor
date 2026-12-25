package service

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relay/channel/task/taskcommon"
	relaycommon "github.com/QuantumNous/new-api/relay/common"

	"github.com/samber/lo"
	"golang.org/x/sync/errgroup"
)

type playgroundVideoMediaMarker struct {
	RequestID string         `json:"request_id,omitempty"`
	Prompt    string         `json:"prompt,omitempty"`
	Model     string         `json:"model,omitempty"`
	Workflow  string         `json:"workflow,omitempty"`
	Size      string         `json:"size,omitempty"`
	Duration  int            `json:"duration,omitempty"`
	Seconds   string         `json:"seconds,omitempty"`
	Group     string         `json:"group,omitempty"`
	Endpoint  string         `json:"endpoint,omitempty"`
	Metadata  map[string]any `json:"metadata,omitempty"`
	CachedURL string         `json:"cached_url,omitempty"`
	Item      any            `json:"item,omitempty"`
	Error     string         `json:"error,omitempty"`
}

type playgroundVideoMediaItem struct {
	ID            string         `json:"id"`
	Kind          string         `json:"kind"`
	URL           string         `json:"url"`
	DisplayURL    string         `json:"displayUrl"`
	CachedURL     string         `json:"cachedUrl"`
	OriginalURL   string         `json:"originalUrl,omitempty"`
	Filename      string         `json:"filename"`
	Prompt        string         `json:"prompt,omitempty"`
	Model         string         `json:"model,omitempty"`
	Workflow      string         `json:"workflow,omitempty"`
	RevisedPrompt string         `json:"revisedPrompt,omitempty"`
	Status        string         `json:"status"`
	CacheStatus   string         `json:"cacheStatus"`
	CreatedAt     string         `json:"createdAt"`
	ExpiresAt     string         `json:"expiresAt"`
	Metadata      map[string]any `json:"metadata,omitempty"`
}

type TaskPollingSummary struct {
	Total             int            `json:"total"`
	Processed         int            `json:"processed"`
	FixedNullTasks    int            `json:"fixed_null_tasks"`
	SkippedPlayground int            `json:"skipped_playground"`
	PlatformCount     map[string]int `json:"platform_count"`
}

type taskPollingChannelBatch struct {
	ids   []string
	tasks map[string]*model.Task
}

func groupTaskPollingByChannel(tasks []*model.Task) (map[int]*taskPollingChannelBatch, []int64) {
	batches := make(map[int]*taskPollingChannelBatch)
	var missingIDs []int64
	for _, task := range tasks {
		upstreamID := task.GetUpstreamTaskID()
		if upstreamID == "" {
			missingIDs = append(missingIDs, task.ID)
			continue
		}
		batch := batches[task.ChannelId]
		if batch == nil {
			batch = &taskPollingChannelBatch{tasks: make(map[string]*model.Task)}
			batches[task.ChannelId] = batch
		}
		batch.ids = append(batch.ids, upstreamID)
		batch.tasks[upstreamID] = task
	}
	return batches, missingIDs
}

const (
	asyncVideoWatchInterval = 15 * time.Second
	asyncVideoWatchTimeout  = 35 * time.Minute
	asyncVideoFetchTimeout  = 30 * time.Second
	asyncVideoTimeoutReason = "视频任务超过35分钟未完成，已自动退款"
)

var activeAsyncVideoWatchers sync.Map

// TaskPollingAdaptor 定义轮询所需的最小适配器接口，避免 service -> relay 的循环依赖
type TaskPollingAdaptor interface {
	Init(info *relaycommon.RelayInfo)
	FetchTask(baseURL string, key string, body map[string]any, proxy string) (*http.Response, error)
	ParseTaskResult(body []byte) (*relaycommon.TaskInfo, error)
	// AdjustBillingOnComplete 在任务到达终态（成功/失败）时由轮询循环调用。
	// 返回正数触发差额结算（补扣/退还），返回 0 保持预扣费金额不变。
	AdjustBillingOnComplete(task *model.Task, taskResult *relaycommon.TaskInfo) int
}

type taskPollingContextAdaptor interface {
	FetchTaskContext(ctx context.Context, baseURL string, key string, body map[string]any, proxy string) (*http.Response, error)
}

// GetTaskAdaptorFunc 由 main 包注入，用于获取指定平台的任务适配器。
// 打破 service -> relay -> relay/channel -> service 的循环依赖。
var GetTaskAdaptorFunc func(platform constant.TaskPlatform) TaskPollingAdaptor

// sweepTimedOutTasks 在主轮询之前独立清理超时任务。
// 每次最多处理 100 条，剩余的下个周期继续处理。
// 使用 per-task CAS (UpdateWithStatus) 防止覆盖被正常轮询已推进的任务。
func sweepTimedOutTasks(ctx context.Context) {
	if constant.TaskTimeoutMinutes <= 0 {
		return
	}
	cutoff := time.Now().Unix() - int64(constant.TaskTimeoutMinutes)*60
	tasks := model.GetTimedOutUnfinishedTasks(cutoff, 100)
	if len(tasks) == 0 {
		return
	}

	const legacyTaskCutoff int64 = 1740182400 // 2026-02-22 00:00:00 UTC
	reason := fmt.Sprintf("任务超时（%d分钟）", constant.TaskTimeoutMinutes)
	legacyReason := "任务超时（旧系统遗留任务，不进行退款，请联系管理员）"
	now := time.Now().Unix()
	timedOutCount := 0

	for _, task := range tasks {
		// Upscaling owns acceptance-aware settlement. A provider-accepted job
		// must never be refunded by the generic task timeout sweeper.
		if task.Platform == constant.TaskPlatformPlaygroundUpscale {
			continue
		}
		isLegacy := task.SubmitTime > 0 && task.SubmitTime < legacyTaskCutoff

		oldStatus := task.Status
		task.Status = model.TaskStatusFailure
		task.Progress = "100%"
		task.FinishTime = now
		if isLegacy {
			task.FailReason = legacyReason
		} else {
			task.FailReason = reason
		}

		if !isLegacy {
			PrepareTaskBillingAdjustment(task, 0, reason)
		}
		won, err := task.UpdateWithStatus(oldStatus)
		if err != nil {
			logger.LogError(ctx, fmt.Sprintf("sweepTimedOutTasks CAS update error for task %s: %v", task.TaskID, err))
			continue
		}
		if !won {
			logger.LogInfo(ctx, fmt.Sprintf("sweepTimedOutTasks: task %s already transitioned, skip", task.TaskID))
			continue
		}
		timedOutCount++
		applyPreparedTaskBilling(ctx, task)
	}

	if timedOutCount > 0 {
		logger.LogInfo(ctx, fmt.Sprintf("sweepTimedOutTasks: timed out %d tasks", timedOutCount))
	}
}

// TaskPollingLoop 主轮询循环，每 15 秒检查一次未完成的任务
func TaskPollingLoop() {
	for {
		time.Sleep(time.Duration(15) * time.Second)
		common.SysLog("任务进度轮询开始")
		RunTaskPollingOnce(context.TODO(), nil)
		common.SysLog("任务进度轮询完成")
	}
}

func RunTaskPollingOnce(ctx context.Context, progress func(processed, total int)) TaskPollingSummary {
	if ctx == nil {
		ctx = context.Background()
	}
	sweepTimedOutTasks(ctx)
	allTasks := model.GetAllUnFinishSyncTasks(constant.TaskQueryLimit)
	summary := TaskPollingSummary{
		Total:         len(allTasks),
		PlatformCount: make(map[string]int),
	}
	if progress != nil {
		progress(0, summary.Total)
	}
	platformTask := make(map[constant.TaskPlatform][]*model.Task)
	for _, t := range allTasks {
		summary.PlatformCount[string(t.Platform)]++
		if isAsyncVideoTask(t) && asyncVideoTaskExpired(t, time.Now()) {
			done, err := finalizeAsyncVideoTaskTimeout(ctx, t.TaskID)
			if err != nil {
				logger.LogWarn(ctx, fmt.Sprintf("failed to finalize timed out async video task %s: %s", t.TaskID, err.Error()))
			}
			if done {
				summary.Processed++
				if progress != nil {
					progress(summary.Processed, summary.Total)
				}
				continue
			}
		}
		platformTask[t.Platform] = append(platformTask[t.Platform], t)
	}
	for platform, tasks := range platformTask {
		if len(tasks) == 0 {
			continue
		}
		if platform == constant.TaskPlatformPlaygroundImage || platform == constant.TaskPlatformPlaygroundUpscale {
			summary.SkippedPlayground += len(tasks)
			summary.Processed += len(tasks)
			if progress != nil {
				progress(summary.Processed, summary.Total)
			}
			continue
		}
		batches, _ := groupTaskPollingByChannel(tasks)
		for _, task := range tasks {
			if task.GetUpstreamTaskID() != "" {
				continue
			}
			oldStatus := task.Status
			task.Status, task.Progress, task.FinishTime = model.TaskStatusFailure, "100%", common.GetTimestamp()
			task.FailReason = "任务缺少上游任务编号"
			PrepareTaskBillingAdjustment(task, 0, task.FailReason)
			if won, err := task.UpdateWithStatus(oldStatus); err != nil {
				logger.LogError(ctx, fmt.Sprintf("failed to finalize task %d without upstream ID: %v", task.ID, err))
			} else if won {
				summary.FixedNullTasks++
				applyPreparedTaskBilling(ctx, task)
			}
		}
		dispatchChannelPolling(ctx, platform, batches)
		summary.Processed += len(tasks)
		if progress != nil {
			progress(summary.Processed, summary.Total)
		}
	}
	if progress != nil && summary.Total == 0 {
		progress(0, 0)
	}
	return summary
}

func WatchAsyncVideoTask(taskID string) {
	taskID = strings.TrimSpace(taskID)
	if taskID == "" {
		return
	}
	if _, loaded := activeAsyncVideoWatchers.LoadOrStore(taskID, struct{}{}); loaded {
		return
	}
	defer activeAsyncVideoWatchers.Delete(taskID)

	timer := time.NewTimer(asyncVideoWatchTimeout)
	defer timer.Stop()
	ticker := time.NewTicker(asyncVideoWatchInterval)
	defer ticker.Stop()

	for {
		select {
		case <-timer.C:
			ctx := context.Background()
			done, err := finalizeAsyncVideoTaskTimeout(ctx, taskID)
			if err != nil {
				logger.LogWarn(ctx, fmt.Sprintf("async video watcher timeout finalization failed for task %s: %s", taskID, err.Error()))
			} else if done {
				logger.LogWarn(ctx, fmt.Sprintf("async video watcher timed out and finalized task %s", taskID))
			}
			return
		case <-ticker.C:
			done, err := pollAsyncVideoTaskByPublicID(context.Background(), taskID)
			if err != nil {
				logger.LogWarn(context.Background(), fmt.Sprintf("async video watcher failed for task %s: %s", taskID, err.Error()))
				continue
			}
			if done {
				return
			}
		}
	}
}

func isAsyncVideoTask(task *model.Task) bool {
	if task == nil {
		return false
	}
	return task.Platform != constant.TaskPlatformMidjourney &&
		task.Platform != constant.TaskPlatformSuno &&
		task.Platform != constant.TaskPlatformPlaygroundImage &&
		task.Platform != constant.TaskPlatformPlaygroundUpscale
}

func asyncVideoTaskExpired(task *model.Task, now time.Time) bool {
	if !isAsyncVideoTask(task) {
		return false
	}
	startedAt := task.SubmitTime
	if startedAt <= 0 {
		startedAt = task.CreatedAt
	}
	return startedAt > 0 && now.Unix()-startedAt >= int64(asyncVideoWatchTimeout/time.Second)
}

func finalizeAsyncVideoTaskTimeout(ctx context.Context, taskID string) (bool, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	done, pollErr := pollAsyncVideoTaskByPublicID(ctx, taskID)
	if done {
		return true, nil
	}
	if pollErr != nil {
		logger.LogWarn(ctx, fmt.Sprintf("final async video poll failed for task %s: %s", taskID, pollErr.Error()))
	}

	task, exists, err := model.GetByOnlyTaskId(taskID)
	if err != nil {
		return false, err
	}
	if !exists || task == nil {
		return true, nil
	}
	if task.Status == model.TaskStatusSuccess || task.Status == model.TaskStatusFailure {
		return true, nil
	}

	oldStatus := task.Status
	now := time.Now().Unix()
	task.Status = model.TaskStatusFailure
	task.Progress = taskcommon.ProgressComplete
	task.FinishTime = now
	task.FailReason = asyncVideoTimeoutReason
	PrepareTaskBillingAdjustment(task, 0, asyncVideoTimeoutReason)
	won, err := task.UpdateWithStatus(oldStatus)
	if err != nil {
		return false, err
	}
	if !won {
		return true, nil
	}

	extra := map[string]interface{}{
		"fail_reason":        asyncVideoTimeoutReason,
		"failure_kind":       "media_task_timeout",
		"final_log_type":     "error",
		"refund_reason":      "media_task_timeout",
		"billing_settlement": "refund_scheduled",
		"model_name":         taskModelName(task),
		"group":              task.Group,
	}
	if task.ChannelId > 0 {
		extra["channel_id"] = task.ChannelId
	}
	if upstreamTaskID := strings.TrimSpace(task.GetUpstreamTaskID()); upstreamTaskID != "" {
		extra["upstream_task_id"] = upstreamTaskID
	}
	if task.StartTime > 0 && task.FinishTime >= task.StartTime {
		extra["use_time"] = int(task.FinishTime - task.StartTime)
	}
	if task.Quota > 0 {
		extra["pre_refund_quota"] = task.Quota
	}
	if task.PrivateData.TokenId > 0 {
		extra["token_id"] = task.PrivateData.TokenId
	}
	if err := model.UpdatePlaygroundVideoTaskConsumeLogResult(task.UserId, task.TaskID, "", task.FinishTime, string(model.TaskStatusFailure), extra); err != nil {
		logger.LogError(ctx, fmt.Sprintf("failed to update timed out playground video task log %s: %s", task.TaskID, err.Error()))
	}
	applyPreparedTaskBilling(ctx, task)
	return true, nil
}

func pollAsyncVideoTaskByPublicID(ctx context.Context, taskID string) (bool, error) {
	task, exists, err := model.GetByOnlyTaskId(taskID)
	if err != nil {
		return false, err
	}
	if !exists || task == nil {
		return true, nil
	}
	if task.Status == model.TaskStatusSuccess || task.Status == model.TaskStatusFailure {
		return true, nil
	}
	upstreamID := strings.TrimSpace(task.GetUpstreamTaskID())
	if upstreamID == "" {
		return false, nil
	}
	if err := updateVideoTasks(ctx, task.Platform, task.ChannelId, []string{upstreamID}, map[string]*model.Task{upstreamID: task}); err != nil {
		return false, err
	}
	refreshed, exists, err := model.GetByOnlyTaskId(taskID)
	if err != nil {
		return false, err
	}
	if !exists || refreshed == nil {
		return true, nil
	}
	return refreshed.Status == model.TaskStatusSuccess || refreshed.Status == model.TaskStatusFailure, nil
}

func updateSunoTasks(ctx context.Context, channelId int, taskIds []string, taskM map[string]*model.Task) error {
	logger.LogInfo(ctx, fmt.Sprintf("渠道 #%d 未完成的任务有: %d", channelId, len(taskIds)))
	if len(taskIds) == 0 {
		return nil
	}
	ch, err := model.CacheGetChannel(channelId)
	if err != nil {
		return fmt.Errorf("CacheGetChannel failed: %w", err)
	}
	adaptor := GetTaskAdaptorFunc(constant.TaskPlatformSuno)
	if adaptor == nil {
		return errors.New("adaptor not found")
	}
	proxy := ch.GetSetting().Proxy
	resp, err := adaptor.FetchTask(*ch.BaseURL, ch.Key, map[string]any{
		"ids": taskIds,
	}, proxy)
	if err != nil {
		common.SysLog(fmt.Sprintf("Get Task Do req error: %v", err))
		return err
	}
	if resp.StatusCode != http.StatusOK {
		logger.LogError(ctx, fmt.Sprintf("Get Task status code: %d", resp.StatusCode))
		return fmt.Errorf("Get Task status code: %d", resp.StatusCode)
	}
	defer resp.Body.Close()
	responseBody, err := io.ReadAll(resp.Body)
	if err != nil {
		common.SysLog(fmt.Sprintf("Get Suno Task parse body error: %v", err))
		return err
	}
	var responseItems dto.TaskResponse[[]dto.SunoDataResponse]
	err = common.Unmarshal(responseBody, &responseItems)
	if err != nil {
		logger.LogError(ctx, fmt.Sprintf("Get Suno Task parse body error2: %v, body: %s", err, string(responseBody)))
		return err
	}
	if !responseItems.IsSuccess() {
		common.SysLog(fmt.Sprintf("渠道 #%d 未完成的任务有: %d, 成功获取到任务数: %s", channelId, len(taskIds), string(responseBody)))
		return err
	}

	for _, responseItem := range responseItems.Data {
		task := taskM[responseItem.TaskID]
		if task == nil || !taskNeedsUpdate(task, responseItem) {
			continue
		}

		oldStatus := task.Status
		task.Status = lo.If(model.TaskStatus(responseItem.Status) != "", model.TaskStatus(responseItem.Status)).Else(task.Status)
		task.FailReason = lo.If(responseItem.FailReason != "", responseItem.FailReason).Else(task.FailReason)
		task.SubmitTime = lo.If(responseItem.SubmitTime != 0, responseItem.SubmitTime).Else(task.SubmitTime)
		task.StartTime = lo.If(responseItem.StartTime != 0, responseItem.StartTime).Else(task.StartTime)
		task.FinishTime = lo.If(responseItem.FinishTime != 0, responseItem.FinishTime).Else(task.FinishTime)
		if responseItem.FailReason != "" || task.Status == model.TaskStatusFailure {
			logger.LogInfo(ctx, task.TaskID+" 构建失败，"+task.FailReason)
			task.Status = model.TaskStatusFailure
			task.Progress = "100%"
			PrepareTaskBillingAdjustment(task, 0, task.FailReason)
		}
		if task.Status == model.TaskStatusSuccess {
			task.Progress = "100%"
		}
		task.Data = responseItem.Data

		won, err := task.UpdateWithStatus(oldStatus)
		if err != nil {
			common.SysLog("UpdateSunoTask task error: " + err.Error())
		} else if won {
			applyPreparedTaskBilling(ctx, task)
		}
	}
	return nil
}

// taskNeedsUpdate 检查 Suno 任务是否需要更新
func taskNeedsUpdate(oldTask *model.Task, newTask dto.SunoDataResponse) bool {
	if oldTask.SubmitTime != newTask.SubmitTime {
		return true
	}
	if oldTask.StartTime != newTask.StartTime {
		return true
	}
	if oldTask.FinishTime != newTask.FinishTime {
		return true
	}
	if string(oldTask.Status) != newTask.Status {
		return true
	}
	if oldTask.FailReason != newTask.FailReason {
		return true
	}

	if (oldTask.Status == model.TaskStatusFailure || oldTask.Status == model.TaskStatusSuccess) && oldTask.Progress != "100%" {
		return true
	}

	oldData, _ := common.Marshal(oldTask.Data)
	newData, _ := common.Marshal(newTask.Data)

	sort.Slice(oldData, func(i, j int) bool {
		return oldData[i] < oldData[j]
	})
	sort.Slice(newData, func(i, j int) bool {
		return newData[i] < newData[j]
	})

	if string(oldData) != string(newData) {
		return true
	}
	return false
}

// UpdateVideoTasks 按渠道更新所有视频任务
func UpdateVideoTasks(ctx context.Context, platform constant.TaskPlatform, taskChannelM map[int][]string, taskM map[string]*model.Task) error {
	batches := make(map[int]*taskPollingChannelBatch, len(taskChannelM))
	for channelID, ids := range taskChannelM {
		batch := &taskPollingChannelBatch{ids: ids, tasks: make(map[string]*model.Task, len(ids))}
		for _, id := range ids {
			if task := taskM[id]; task != nil && task.ChannelId == channelID {
				batch.tasks[id] = task
			}
		}
		batches[channelID] = batch
	}
	dispatchChannelPolling(ctx, platform, batches)
	return ctx.Err()
}

func dispatchChannelPolling(ctx context.Context, platform constant.TaskPlatform, batches map[int]*taskPollingChannelBatch) {
	if platform == constant.TaskPlatformMidjourney {
		return
	}
	var workers errgroup.Group
	workers.SetLimit(8)
	for channelID, batch := range batches {
		if ctx.Err() != nil {
			break
		}
		workers.Go(func() error {
			var err error
			if platform == constant.TaskPlatformSuno {
				err = updateSunoTasks(ctx, channelID, batch.ids, batch.tasks)
			} else {
				err = updateVideoTasks(ctx, platform, channelID, batch.ids, batch.tasks)
			}
			if err != nil && ctx.Err() == nil {
				logger.LogError(ctx, fmt.Sprintf("failed to poll channel %d: %v", channelID, err))
			}
			return nil
		})
	}
	_ = workers.Wait()
}

func updateVideoTasks(ctx context.Context, platform constant.TaskPlatform, channelId int, taskIds []string, taskM map[string]*model.Task) error {
	logger.LogInfo(ctx, fmt.Sprintf("Channel #%d pending video tasks: %d", channelId, len(taskIds)))
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if len(taskIds) == 0 {
		return nil
	}
	cacheGetChannel, err := model.CacheGetChannel(channelId)
	if err != nil {
		// A channel lookup can fail transiently. Leave the task for the next
		// poll or the timeout path, which records a durable refund.
		return fmt.Errorf("CacheGetChannel failed: %w", err)
	}
	if GetTaskAdaptorFunc == nil {
		return fmt.Errorf("video adaptor factory not initialized")
	}
	adaptor := GetTaskAdaptorFunc(platform)
	if adaptor == nil {
		return fmt.Errorf("video adaptor not found")
	}
	info := &relaycommon.RelayInfo{}
	info.ChannelMeta = &relaycommon.ChannelMeta{
		ChannelBaseUrl: cacheGetChannel.GetBaseURL(),
	}
	info.ApiKey = cacheGetChannel.Key
	adaptor.Init(info)
	skipDelay := cacheGetChannel.GetOtherSettings().DisableTaskPollingSleep
	for i, taskId := range taskIds {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if err := updateVideoSingleTask(ctx, adaptor, cacheGetChannel, taskId, taskM); err != nil {
			logger.LogError(ctx, fmt.Sprintf("Failed to update video task %s: %s", taskId, err.Error()))
		}
		if !skipDelay && i+1 < len(taskIds) {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(time.Second):
			}
		}
	}
	return nil
}

func updateVideoSingleTask(ctx context.Context, adaptor TaskPollingAdaptor, ch *model.Channel, taskId string, taskM map[string]*model.Task) error {
	if ctx == nil {
		ctx = context.Background()
	}
	baseURL := constant.ChannelBaseURLs[ch.Type]
	if ch.GetBaseURL() != "" {
		baseURL = ch.GetBaseURL()
	}
	proxy := ch.GetSetting().Proxy

	task := taskM[taskId]
	if task == nil {
		logger.LogError(ctx, fmt.Sprintf("Task %s not found in taskM", taskId))
		return fmt.Errorf("task %s not found", taskId)
	}
	key := ch.Key

	privateData := task.PrivateData
	if privateData.Key != "" {
		key = privateData.Key
	}
	fetchCtx, cancelFetch := context.WithTimeout(ctx, asyncVideoFetchTimeout)
	defer cancelFetch()
	fetchBody := map[string]any{
		"task_id":        task.GetUpstreamTaskID(),
		"action":         task.Action,
		"origin_model":   task.Properties.OriginModelName,
		"upstream_model": task.Properties.UpstreamModelName,
	}
	var resp *http.Response
	var err error
	if contextAdaptor, ok := adaptor.(taskPollingContextAdaptor); ok {
		resp, err = contextAdaptor.FetchTaskContext(fetchCtx, baseURL, key, fetchBody, proxy)
	} else {
		resp, err = adaptor.FetchTask(baseURL, key, fetchBody, proxy)
	}
	if err != nil {
		return fmt.Errorf("fetchTask failed for task %s: %w", taskId, err)
	}
	defer resp.Body.Close()
	isSeedance26 := dto.IsSeedance26Model(task.Properties.OriginModelName)
	if isSeedance26 && resp.StatusCode != http.StatusOK {
		return fmt.Errorf("Seedance 2.6 task lookup returned HTTP %d", resp.StatusCode)
	}
	responseBody, err := io.ReadAll(resp.Body)
	if err != nil {
		return fmt.Errorf("readAll failed for task %s: %w", taskId, err)
	}

	logger.LogDebug(ctx, "updateVideoSingleTask response: %s", responseBody)

	snap := task.Snapshot()
	originalData := append([]byte(nil), task.Data...)
	playgroundMarker := extractPlaygroundVideoMediaMarker(originalData)

	taskResult := &relaycommon.TaskInfo{}
	// try parse as New API response format
	var responseItems dto.TaskResponse[model.Task]
	if err = common.Unmarshal(responseBody, &responseItems); !isSeedance26 && err == nil && responseItems.IsSuccess() {
		logger.LogDebug(ctx, "updateVideoSingleTask parsed as new api response format: %+v", responseItems)
		t := responseItems.Data
		taskResult.TaskID = t.TaskID
		taskResult.Status = string(t.Status)
		taskResult.Url = t.GetResultURL()
		taskResult.Progress = t.Progress
		taskResult.Reason = t.FailReason
		task.Data = t.Data
	} else if taskResult, err = adaptor.ParseTaskResult(responseBody); err != nil {
		return fmt.Errorf("parseTaskResult failed for task %s: %w", taskId, err)
	}
	settledUnits := 0
	if isSeedance26 && taskResult.Status == model.TaskStatusSuccess {
		taskResult.TotalTokens = seedance26UsageTokens(responseBody)
		if taskResult.TotalTokens == 0 {
			settledUnits = seedance26SettledUnits(fetchCtx, task, ch, key)
			taskResult.TotalTokens = settledUnits
		}
		snapshot := task.PrivateData.BillingContext
		if taskResult.TotalTokens == 0 || snapshot == nil || snapshot.ModelRatio <= 0 {
			return fmt.Errorf("Seedance 2.6 result has no verifiable video token usage or pricing snapshot")
		}
	}

	sanitized := redactVideoResponseBody(responseBody)
	if settledUnits > 0 {
		var payload map[string]any
		if common.Unmarshal(sanitized, &payload) != nil || payload == nil {
			return errors.New("invalid Seedance 2.6 video result")
		}
		payload["billing_usage"] = map[string]any{"video_tokens": settledUnits, "source": "settled_task"}
		sanitized, err = common.Marshal(payload)
		if err != nil {
			return err
		}
	}
	task.Data = mergePlaygroundVideoTaskData(sanitized, playgroundMarker)

	logger.LogDebug(ctx, "updateVideoSingleTask taskResult: %+v", taskResult)

	now := time.Now().Unix()
	if taskResult.Status == "" {
		//taskResult = relaycommon.FailTaskInfo("upstream returned empty status")
		errorResult := &dto.GeneralErrorResponse{}
		if err = common.Unmarshal(responseBody, &errorResult); err == nil {
			openaiError := errorResult.TryToOpenAIError()
			if openaiError != nil {
				// 返回规范的 OpenAI 错误格式，提取错误信息，判断错误是否为任务失败
				if openaiError.Code == "429" {
					// 429 错误通常表示请求过多或速率限制，暂时不认为是任务失败，保持原状态等待下一轮轮询
					return nil
				}

				// 其他错误认为是任务失败，记录错误信息并更新任务状态
				taskResult = relaycommon.FailTaskInfo("upstream returned error")
			} else {
				// unknown error format, log original response
				logger.LogError(ctx, fmt.Sprintf("Task %s returned empty status with unrecognized error format, response: %s", taskId, string(responseBody)))
				taskResult = relaycommon.FailTaskInfo("upstream returned unrecognized message")
			}
		}
	}
	if taskResult.Status == string(model.TaskStatusFailure) {
		taskResult.Reason = "视频生成失败，请稍后重试。"
	}
	if taskResult.Status == model.TaskStatusSuccess && dto.IsHappyWanModel(task.Properties.OriginModelName) &&
		!happyWanCompletedOutputMatches(task, responseBody, taskResult.Url) {
		taskResult = relaycommon.FailTaskInfo("视频输出规格不符，请稍后重试。")
	}

	shouldRefund := false
	shouldSettle := false
	quota := task.Quota

	task.Status = model.TaskStatus(taskResult.Status)
	switch taskResult.Status {
	case model.TaskStatusSubmitted:
		task.Progress = taskcommon.ProgressSubmitted
	case model.TaskStatusQueued:
		task.Progress = taskcommon.ProgressQueued
	case model.TaskStatusInProgress:
		task.Progress = taskcommon.ProgressInProgress
		if task.StartTime == 0 {
			task.StartTime = now
		}
	case model.TaskStatusSuccess:
		task.Progress = taskcommon.ProgressComplete
		if task.FinishTime == 0 {
			task.FinishTime = now
		}
		resultURLForCache := taskResult.Url
		if strings.HasPrefix(taskResult.Url, "data:") {
			// data: URI (e.g. Vertex base64 encoded video) — keep in Data, not in ResultURL
			task.PrivateData.ResultURL = taskcommon.BuildProxyURL(task.TaskID)
		} else if taskResult.Url != "" {
			// Direct upstream URL (e.g. Kling, Ali, Doubao, etc.)
			task.PrivateData.ResultURL = taskResult.Url
		} else {
			// No URL from adaptor — construct proxy URL using public task ID
			task.PrivateData.ResultURL = taskcommon.BuildProxyURL(task.TaskID)
		}
		if snap.Status != model.TaskStatusSuccess {
			videoMarker := playgroundMarker
			if videoMarker == nil {
				videoMarker = taskVideoMediaMarker(task)
			}
			if videoMarker != nil {
				if strings.TrimSpace(resultURLForCache) == "" {
					resultURLForCache = task.GetResultURL()
				}
				item, err := cachePlaygroundVideoTaskResult(ctx, task, videoMarker, resultURLForCache, ch)
				if err != nil {
					if isSeedance26 {
						return fmt.Errorf("Seedance 2.6 result is not ready for download: %w", err)
					}
					logger.LogError(ctx, fmt.Sprintf("cache video task %s failed: %s", task.TaskID, err.Error()))
					videoMarker.Error = err.Error()
					if dto.IsMagi2Model(task.Properties.OriginModelName) {
						taskResult = relaycommon.FailTaskInfo("视频输出规格校验失败，请稍后重试。")
						taskResult.Url = ""
						task.Status = model.TaskStatusFailure
						task.Progress = taskcommon.ProgressComplete
						task.FailReason = taskResult.Reason
						task.PrivateData.ResultURL = ""
						shouldSettle = false
						if quota != 0 {
							shouldRefund = true
						}
					}
				} else if item != nil {
					videoMarker.CachedURL = item.URL
					videoMarker.Item = item
					task.PrivateData.ResultURL = item.URL
				}
				task.Data = mergePlaygroundVideoTaskData(task.Data, videoMarker)
			}
			extra := map[string]interface{}{}
			if task.ChannelId > 0 {
				extra["channel_id"] = task.ChannelId
			}
			if upstreamTaskID := strings.TrimSpace(task.GetUpstreamTaskID()); upstreamTaskID != "" {
				extra["upstream_task_id"] = upstreamTaskID
			}
			if task.StartTime > 0 && task.FinishTime >= task.StartTime {
				extra["use_time"] = int(task.FinishTime - task.StartTime)
			}
			if task.Quota > 0 {
				extra["actual_quota"] = task.Quota
			}
			extra["model_name"] = taskModelName(task)
			extra["group"] = task.Group
			if task.PrivateData.TokenId > 0 {
				extra["token_id"] = task.PrivateData.TokenId
			}
			resultURL := task.GetResultURL()
			if taskResult.Status != string(model.TaskStatusSuccess) {
				resultURL = ""
				extra["fail_reason"] = task.FailReason
				extra["billing_settlement"] = "refund_scheduled"
			}
			if err := model.UpdatePlaygroundVideoTaskConsumeLogResult(task.UserId, task.TaskID, resultURL, task.FinishTime, taskResult.Status, extra); err != nil {
				logger.LogError(ctx, fmt.Sprintf("failed to update playground video task log %s: %s", task.TaskID, err.Error()))
			}
		}
		shouldSettle = shouldSettle && taskResult.Status == string(model.TaskStatusSuccess)
	case model.TaskStatusFailure:
		logger.LogJson(ctx, fmt.Sprintf("Task %s failed", taskId), task)
		task.Status = model.TaskStatusFailure
		task.Progress = taskcommon.ProgressComplete
		if task.FinishTime == 0 {
			task.FinishTime = now
		}
		task.FailReason = "视频生成失败，请稍后重试。"
		logger.LogInfo(ctx, fmt.Sprintf("Task %s failed: %s", task.TaskID, task.FailReason))
		taskResult.Progress = taskcommon.ProgressComplete
		if quota != 0 {
			shouldRefund = true
		}
	default:
		return fmt.Errorf("unknown task status %s for task %s", taskResult.Status, task.TaskID)
	}
	if taskResult.Progress != "" {
		task.Progress = taskResult.Progress
	}

	isDone := task.Status == model.TaskStatusSuccess || task.Status == model.TaskStatusFailure
	if isDone && snap.Status != task.Status {
		if shouldSettle {
			prepareCompletedTaskBilling(ctx, adaptor, task, taskResult)
		}
		if shouldRefund {
			PrepareTaskBillingAdjustment(task, 0, task.FailReason)
		}
		won, err := task.UpdateWithStatus(snap.Status)
		if err != nil {
			logger.LogError(ctx, fmt.Sprintf("UpdateWithStatus failed for task %s: %s", task.TaskID, err.Error()))
			shouldRefund = false
		} else if !won {
			logger.LogWarn(ctx, fmt.Sprintf("Task %s already transitioned by another process, skip billing", task.TaskID))
			shouldRefund = false
		} else {
			applyPreparedTaskBilling(ctx, task)
		}
	} else if !snap.Equal(task.Snapshot()) {
		if _, err := task.UpdateWithStatus(snap.Status); err != nil {
			logger.LogError(ctx, fmt.Sprintf("Failed to update task %s: %s", task.TaskID, err.Error()))
		}
	} else {
		// No changes, skip update
		logger.LogDebug(ctx, "No update needed for task %s", task.TaskID)
	}

	if shouldRefund {
		extra := map[string]interface{}{
			"fail_reason":        task.FailReason,
			"failure_kind":       "media_task_failed",
			"final_log_type":     "error",
			"refund_reason":      "media_task_failed",
			"billing_settlement": "refund_scheduled",
		}
		if task.ChannelId > 0 {
			extra["channel_id"] = task.ChannelId
		}
		if upstreamTaskID := strings.TrimSpace(task.GetUpstreamTaskID()); upstreamTaskID != "" {
			extra["upstream_task_id"] = upstreamTaskID
		}
		if task.StartTime > 0 && task.FinishTime >= task.StartTime {
			extra["use_time"] = int(task.FinishTime - task.StartTime)
		}
		if task.Quota > 0 {
			extra["pre_refund_quota"] = task.Quota
		}
		extra["model_name"] = taskModelName(task)
		extra["group"] = task.Group
		if task.PrivateData.TokenId > 0 {
			extra["token_id"] = task.PrivateData.TokenId
		}
		if err := model.UpdatePlaygroundVideoTaskConsumeLogResult(task.UserId, task.TaskID, "", task.FinishTime, string(model.TaskStatusFailure), extra); err != nil {
			logger.LogError(ctx, fmt.Sprintf("failed to update failed playground video task log %s: %s", task.TaskID, err.Error()))
		}
	}

	return nil
}

func redactVideoResponseBody(body []byte) []byte {
	var m map[string]any
	if err := common.Unmarshal(body, &m); err != nil {
		return []byte("{}")
	}
	redactVideoResponseMap(m)
	b, err := common.Marshal(m)
	if err != nil {
		return []byte("{}")
	}
	return b
}

func redactVideoResponseMap(value map[string]any) {
	for key, item := range value {
		normalized := strings.ToLower(strings.TrimSpace(key))
		if isPrivateVideoResponseKey(normalized) {
			delete(value, key)
			continue
		}
		switch typed := item.(type) {
		case map[string]any:
			redactVideoResponseMap(typed)
		case []any:
			for _, child := range typed {
				if childMap, ok := child.(map[string]any); ok {
					redactVideoResponseMap(childMap)
				}
			}
		}
	}
}

func isPrivateVideoResponseKey(key string) bool {
	if strings.Contains(key, "upstream") || strings.Contains(key, "provider") || strings.Contains(key, "supplier") || strings.Contains(key, "channel") {
		return true
	}
	switch key {
	case "id", "task_id", "model", "code", "status_code", "error", "message", "detail", "reason", "fail_reason",
		"request_id", "base_url", "api_key", "raw_response", "bytesbase64encoded", "url", "video_url", "result_url",
		"output_url", "download_url", "signed_url", "last_frame_url", "uri", "link", "href":
		return true
	default:
		return false
	}
}

func extractPlaygroundVideoMediaMarker(data []byte) *playgroundVideoMediaMarker {
	if len(data) == 0 {
		return nil
	}
	var payload map[string]any
	if err := common.Unmarshal(data, &payload); err != nil {
		return nil
	}
	raw, ok := payload["playground_media"]
	if !ok {
		return nil
	}
	encoded, err := common.Marshal(raw)
	if err != nil {
		return nil
	}
	var marker playgroundVideoMediaMarker
	if err := common.Unmarshal(encoded, &marker); err != nil {
		return nil
	}
	if marker.Metadata == nil {
		marker.Metadata = map[string]any{}
	}
	return &marker
}

func taskVideoMediaMarker(task *model.Task) *playgroundVideoMediaMarker {
	if task == nil {
		return nil
	}
	modelName := firstNonEmptyVideoString(task.Properties.OriginModelName, task.Properties.UpstreamModelName)
	if modelName == "" && task.PrivateData.BillingContext != nil {
		modelName = task.PrivateData.BillingContext.OriginModelName
	}
	marker := &playgroundVideoMediaMarker{
		RequestID: task.TaskID,
		Prompt:    truncatePlaygroundVideoText(task.Properties.Input, 3000),
		Model:     truncatePlaygroundVideoText(modelName, 160),
		Workflow:  "video",
		Size:      "",
		Duration:  0,
		Group:     truncatePlaygroundVideoText(task.Group, 50),
		Endpoint:  "/v1/videos",
		Metadata: map[string]any{
			"task_id":    task.TaskID,
			"media_kind": "video",
		},
	}
	if task.Action != "" {
		marker.Metadata["action"] = task.Action
	}
	return marker
}

func magi2TaskSpec(task *model.Task) (seconds, width, height int) {
	if ctx := task.PrivateData.BillingContext; ctx != nil && len(ctx.OtherRatios) > 0 {
		return int(ctx.OtherRatios[dto.Magi2BillingSeconds]), int(ctx.OtherRatios[dto.Magi2BillingWidth]), int(ctx.OtherRatios[dto.Magi2BillingHeight])
	}
	// Historical tasks without a stored specification used the original four-second landscape preset.
	return 4, 1920, 1080
}

func firstNonEmptyVideoString(values ...string) string {
	for _, value := range values {
		value = strings.TrimSpace(value)
		if value != "" {
			return value
		}
	}
	return ""
}

func mergePlaygroundVideoTaskData(data []byte, marker *playgroundVideoMediaMarker) []byte {
	if marker == nil {
		return data
	}
	payload := map[string]any{}
	if len(data) > 0 {
		if err := common.Unmarshal(data, &payload); err != nil {
			if json.Valid(data) {
				payload["response"] = json.RawMessage(data)
			} else {
				payload["raw_response"] = truncatePlaygroundVideoText(string(data), 3000)
			}
		}
	}
	payload["playground_media"] = marker
	encoded, err := common.Marshal(payload)
	if err != nil {
		return data
	}
	return encoded
}

func cachePlaygroundVideoTaskResult(ctx context.Context, task *model.Task, marker *playgroundVideoMediaMarker, rawURL string, ch *model.Channel) (*playgroundVideoMediaItem, error) {
	if task == nil || marker == nil {
		return nil, nil
	}
	rawURL = strings.TrimSpace(rawURL)
	if dto.IsSeedance26Model(task.Properties.OriginModelName) {
		if ch == nil || ch.GetBaseURL() != dto.Seedance26BaseURL || ch.GetTag() != dto.Seedance26ChannelTag {
			return nil, errors.New("Seedance 2.6 channel identity changed")
		}
		upstreamID := strings.TrimSpace(task.GetUpstreamTaskID())
		if upstreamID == "" || upstreamID == task.TaskID {
			return nil, errors.New("Seedance 2.6 upstream task ID is missing")
		}
		contentURL := dto.Seedance26BaseURL + "/v1/videos/" + url.PathEscape(upstreamID) + "/content"
		key := ch.Key
		if task.PrivateData.Key != "" {
			key = task.PrivateData.Key
		}
		// The upstream credential is sent only to the configured content endpoint.
		if rawURL == "" || strings.HasPrefix(rawURL, "/") || strings.HasPrefix(rawURL, dto.Seedance26BaseURL+"/v1/videos/") {
			return cachePlaygroundVideoRemoteMedia(ctx, task, marker, contentURL, key, "")
		}
		item, err := cachePlaygroundVideoRemoteMedia(ctx, task, marker, rawURL, "", "")
		if err == nil {
			return item, nil
		}
		return cachePlaygroundVideoRemoteMedia(ctx, task, marker, contentURL, key, "")
	}
	if rawURL == "" {
		return nil, errors.New("video task returned no media url")
	}
	if strings.HasPrefix(strings.ToLower(rawURL), "data:") {
		return cachePlaygroundVideoDataMedia(task, marker, rawURL)
	}

	item, err := cachePlaygroundVideoRemoteMedia(ctx, task, marker, rawURL, "", "")
	if err == nil || !shouldFallbackToUpstreamVideoContent(rawURL, err) {
		return item, err
	}

	upstreamTaskID := strings.TrimSpace(task.GetUpstreamTaskID())
	if ch == nil || upstreamTaskID == "" || upstreamTaskID == strings.TrimSpace(task.TaskID) {
		return nil, err
	}
	baseURL := strings.TrimRight(strings.TrimSpace(ch.GetBaseURL()), "/")
	if baseURL == "" {
		return nil, err
	}
	upstreamURL := fmt.Sprintf("%s/v1/videos/%s/content", baseURL, upstreamTaskID)
	key := ch.Key
	if strings.TrimSpace(task.PrivateData.Key) != "" {
		key = task.PrivateData.Key
	}
	return cachePlaygroundVideoRemoteMediaWithValidation(ctx, task, marker, upstreamURL, key, ch.GetSetting().Proxy, false)
}

func shouldFallbackToUpstreamVideoContent(rawURL string, err error) bool {
	if err == nil {
		return false
	}
	return strings.Contains(strings.ToLower(rawURL), "/v1/videos/") && strings.Contains(strings.ToLower(rawURL), "/content")
}

func cachePlaygroundVideoRemoteMedia(ctx context.Context, task *model.Task, marker *playgroundVideoMediaMarker, rawURL string, bearerToken string, proxy string) (*playgroundVideoMediaItem, error) {
	return cachePlaygroundVideoRemoteMediaWithValidation(ctx, task, marker, rawURL, bearerToken, proxy, true)
}

func cachePlaygroundVideoRemoteMediaWithValidation(ctx context.Context, task *model.Task, marker *playgroundVideoMediaMarker, rawURL string, bearerToken string, proxy string, rejectPrivateHost bool) (*playgroundVideoMediaItem, error) {
	remoteURL, err := validatePlaygroundVideoMediaURLWithPolicy(rawURL, rejectPrivateHost)
	if err != nil {
		return nil, err
	}
	client := &http.Client{
		Timeout: 90 * time.Second,
		Transport: &http.Transport{
			DialContext: safePlaygroundVideoMediaDialContext,
		},
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 5 {
				return errors.New("too many media redirects")
			}
			if dto.IsSeedance26Model(task.Properties.OriginModelName) &&
				(req.URL.Scheme != via[0].URL.Scheme || req.URL.Host != via[0].URL.Host) {
				req.Header.Del("Authorization")
			}
			_, err := validatePlaygroundVideoMediaURL(req.URL.String())
			return err
		},
	}
	if !rejectPrivateHost {
		client = &http.Client{Timeout: 90 * time.Second}
	}
	if strings.TrimSpace(proxy) != "" {
		if proxyClient, proxyErr := GetHttpClientWithProxy(proxy); proxyErr == nil && proxyClient != nil {
			client = proxyClient
		}
	}
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodGet, remoteURL.String(), nil)
	if err != nil {
		return nil, errors.New("failed to prepare video download")
	}
	httpReq.Header.Set("User-Agent", "NewAPI-Playground-Video-Cache/1.0")
	if strings.TrimSpace(bearerToken) != "" {
		httpReq.Header.Set("Authorization", "Bearer "+strings.TrimSpace(bearerToken))
	}
	resp, err := client.Do(httpReq)
	if err != nil {
		return nil, errors.New("failed to download generated video")
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("video download failed with status %d", resp.StatusCode)
	}
	contentType := strings.ToLower(strings.TrimSpace(strings.Split(resp.Header.Get("Content-Type"), ";")[0]))
	ext := playgroundVideoExtFromContentType(contentType)
	if ext == "" {
		ext = playgroundVideoExtFromPath(remoteURL.Path)
	}
	if ext == "" {
		return nil, errors.New("unsupported video content type")
	}
	maxBytes := playgroundVideoMediaMaxBytes()
	if resp.ContentLength > maxBytes {
		return nil, errors.New("generated video is too large to cache")
	}
	return writePlaygroundVideoMedia(task, marker, rawURL, resp.Body, ext, maxBytes)
}

func cachePlaygroundVideoDataMedia(task *model.Task, marker *playgroundVideoMediaMarker, rawURL string) (*playgroundVideoMediaItem, error) {
	contentType, data, err := decodePlaygroundVideoDataURL(rawURL)
	if err != nil {
		return nil, err
	}
	ext := playgroundVideoExtFromContentType(contentType)
	if ext == "" {
		return nil, errors.New("unsupported video content type")
	}
	maxBytes := playgroundVideoMediaMaxBytes()
	if int64(len(data)) > maxBytes {
		return nil, errors.New("generated video exceeds cache size limit")
	}
	return writePlaygroundVideoMedia(task, marker, rawURL, bytes.NewReader(data), ext, maxBytes)
}

func writePlaygroundVideoMedia(task *model.Task, marker *playgroundVideoMediaMarker, originalURL string, reader io.Reader, ext string, maxBytes int64) (*playgroundVideoMediaItem, error) {
	root := filepath.Join(playgroundVideoMediaCacheRoot(), playgroundVideoMediaUserDirName(task.UserId))
	if err := os.MkdirAll(root, 0o755); err != nil {
		return nil, errors.New("failed to create video cache directory")
	}
	sum := sha256.Sum256([]byte(fmt.Sprintf("%d:%s:%s:%d", time.Now().UnixNano(), originalURL, task.TaskID, task.UserId)))
	id := fmt.Sprintf("%x", sum[:12])
	name := id + ext
	fullPath := filepath.Join(root, name)
	cleanRoot := filepath.Clean(root) + string(os.PathSeparator)
	cleanPath := filepath.Clean(fullPath)
	if !strings.HasPrefix(cleanPath, cleanRoot) {
		return nil, errors.New("invalid video cache path")
	}
	out, err := os.OpenFile(cleanPath, os.O_CREATE|os.O_WRONLY|os.O_EXCL, 0o644)
	if err != nil {
		return nil, errors.New("failed to create cached video file")
	}
	defer out.Close()
	written, err := io.Copy(out, io.LimitReader(reader, maxBytes+1))
	if err != nil {
		_ = os.Remove(cleanPath)
		return nil, errors.New("failed to save generated video")
	}
	if written > maxBytes {
		_ = os.Remove(cleanPath)
		return nil, errors.New("generated video exceeds cache size limit")
	}
	if dto.IsSeedance26Model(task.Properties.OriginModelName) {
		// Never persist a signed source URL in user-facing media metadata.
		originalURL = ""
		header := make([]byte, 12)
		in, err := os.Open(cleanPath)
		if err == nil {
			_, err = io.ReadFull(in, header)
			_ = in.Close()
		}
		if err != nil || string(header[4:8]) != "ftyp" {
			_ = os.Remove(cleanPath)
			return nil, errors.New("Seedance 2.6 result is not an MP4 or MOV file")
		}
	}
	metadata := normalizePlaygroundVideoMetadata(marker.Metadata)
	if metadata == nil {
		metadata = map[string]any{}
	}
	if dto.IsMagi2Model(task.Properties.OriginModelName) || dto.IsMagi2Model(marker.Model) {
		seconds, width, height := magi2TaskSpec(task)
		if !validateMagi2VideoFile(cleanPath, seconds, width, height) {
			_ = os.Remove(cleanPath)
			return nil, errors.New("Magi-2 output did not match its verified MP4 dimensions and duration")
		}
		marker.Duration, marker.Seconds = seconds, strconv.Itoa(seconds)
		marker.Size = fmt.Sprintf("%dx%d", width, height)
		metadata["width"], metadata["height"] = width, height
		metadata["resolution"] = "1080p"
		metadata["output_verified"] = true
	}
	metadata["actual_bytes"] = written
	metadata["task_id"] = task.TaskID
	metadata["request_id"] = marker.RequestID
	if marker.Size != "" {
		metadata["size"] = marker.Size
	}
	if marker.Duration > 0 {
		metadata["duration"] = marker.Duration
	}
	if marker.Seconds != "" {
		metadata["seconds"] = marker.Seconds
	}
	if marker.Group != "" {
		metadata["group"] = marker.Group
	}
	if marker.Endpoint != "" {
		metadata["endpoint"] = marker.Endpoint
	}

	now := time.Now()
	mediaURL := playgroundVideoMediaURLPrefix() + "/" + playgroundVideoMediaUserDirName(task.UserId) + "/" + name
	item := &playgroundVideoMediaItem{
		ID:          id,
		Kind:        "video",
		URL:         mediaURL,
		DisplayURL:  mediaURL,
		CachedURL:   mediaURL,
		OriginalURL: playgroundVideoOriginalURL(originalURL),
		Filename:    name,
		Prompt:      truncatePlaygroundVideoText(marker.Prompt, 3000),
		Model:       truncatePlaygroundVideoText(marker.Model, 160),
		Workflow:    truncatePlaygroundVideoText(marker.Workflow, 120),
		Status:      "ready",
		CacheStatus: "ready",
		CreatedAt:   now.Format(time.RFC3339),
		ExpiresAt:   now.Add(playgroundVideoMediaRetentionDuration()).Format(time.RFC3339),
		Metadata:    metadata,
	}
	if err := writePlaygroundVideoMediaMetadata(cleanPath, item); err != nil {
		_ = os.Remove(cleanPath)
		_ = os.Remove(cleanPath + ".json")
		return nil, errors.New("failed to save video metadata")
	}
	return item, nil
}

func playgroundVideoMediaCacheRoot() string {
	return common.GetEnvOrDefaultString("PLAYGROUND_MEDIA_CACHE_DIR", "/data/media-cache")
}

func playgroundVideoMediaURLPrefix() string {
	prefix := common.GetEnvOrDefaultString("PLAYGROUND_MEDIA_URL_PREFIX", "/pg/media/files")
	return "/" + strings.Trim(strings.TrimSpace(prefix), "/")
}

func playgroundVideoMediaRetentionDuration() time.Duration {
	keepMinutes := common.GetEnvOrDefault("PLAYGROUND_MEDIA_KEEP_MINUTES", 72*60)
	if keepMinutes < 72*60 {
		keepMinutes = 72 * 60
	}
	return time.Duration(keepMinutes) * time.Minute
}

func playgroundVideoMediaMaxBytes() int64 {
	maxMB := common.GetEnvOrDefault("PLAYGROUND_MEDIA_MAX_MB", 256)
	if maxMB < 1 {
		maxMB = 256
	}
	return int64(maxMB) * 1024 * 1024
}

func playgroundVideoMediaUserDirName(userID int) string {
	return fmt.Sprintf("u-%d", userID)
}

func playgroundVideoExtFromContentType(contentType string) string {
	switch strings.ToLower(strings.TrimSpace(contentType)) {
	case "video/mp4":
		return ".mp4"
	case "video/webm":
		return ".webm"
	default:
		return ""
	}
}

func playgroundVideoExtFromPath(path string) string {
	switch strings.ToLower(filepath.Ext(path)) {
	case ".mp4":
		return ".mp4"
	case ".webm":
		return ".webm"
	default:
		return ""
	}
}

func playgroundVideoOriginalURL(rawURL string) string {
	rawURL = strings.TrimSpace(rawURL)
	if rawURL == "" || strings.HasPrefix(strings.ToLower(rawURL), "data:") {
		return ""
	}
	return rawURL
}

func validatePlaygroundVideoMediaURL(raw string) (*url.URL, error) {
	return validatePlaygroundVideoMediaURLWithPolicy(raw, true)
}

func validatePlaygroundVideoMediaURLWithPolicy(raw string, rejectPrivateHost bool) (*url.URL, error) {
	parsed, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || parsed == nil || parsed.Hostname() == "" {
		return nil, errors.New("invalid video url")
	}
	if parsed.Scheme != "https" && parsed.Scheme != "http" {
		return nil, errors.New("only http and https video urls can be cached")
	}
	if rejectPrivateHost && (isPrivatePlaygroundVideoHost(parsed.Hostname()) || playgroundVideoHostResolvesPrivate(parsed.Hostname())) {
		return nil, errors.New("private video urls cannot be cached")
	}
	return parsed, nil
}

func isPrivatePlaygroundVideoHost(host string) bool {
	ip := net.ParseIP(host)
	if ip == nil {
		return false
	}
	return ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified()
}

func playgroundVideoHostResolvesPrivate(host string) bool {
	if net.ParseIP(host) != nil {
		return false
	}
	ips, err := net.LookupIP(host)
	if err != nil || len(ips) == 0 {
		return true
	}
	for _, ip := range ips {
		if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified() {
			return true
		}
	}
	return false
}

func safePlaygroundVideoMediaDialContext(ctx context.Context, network, address string) (net.Conn, error) {
	host, port, err := net.SplitHostPort(address)
	if err != nil {
		return nil, err
	}
	if isPrivatePlaygroundVideoHost(host) {
		return nil, errors.New("private video address cannot be reached")
	}
	ips, err := net.DefaultResolver.LookupIPAddr(ctx, host)
	if err != nil {
		return nil, err
	}
	for _, ipAddr := range ips {
		ip := ipAddr.IP
		if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified() {
			return nil, errors.New("private video address cannot be reached")
		}
	}
	dialer := &net.Dialer{Timeout: 30 * time.Second}
	return dialer.DialContext(ctx, network, net.JoinHostPort(host, port))
}

func decodePlaygroundVideoDataURL(raw string) (string, []byte, error) {
	idx := strings.Index(raw, ",")
	if idx <= 5 {
		return "", nil, errors.New("invalid data video url")
	}
	header := strings.ToLower(strings.TrimSpace(raw[:idx]))
	if !strings.HasPrefix(header, "data:") || !strings.Contains(header, ";base64") {
		return "", nil, errors.New("only base64 data video urls can be cached")
	}
	contentType := strings.TrimSpace(strings.TrimPrefix(strings.Split(header, ";")[0], "data:"))
	if contentType == "" {
		return "", nil, errors.New("missing data video content type")
	}
	data, err := base64.StdEncoding.DecodeString(strings.TrimSpace(raw[idx+1:]))
	if err != nil {
		return "", nil, errors.New("invalid base64 video data")
	}
	return contentType, data, nil
}

func normalizePlaygroundVideoMetadata(metadata map[string]any) map[string]any {
	if len(metadata) == 0 {
		return nil
	}
	encoded, err := json.Marshal(metadata)
	if err != nil || len(encoded) > 8192 {
		return nil
	}
	var normalized map[string]any
	if err := json.Unmarshal(encoded, &normalized); err != nil {
		return nil
	}
	return normalized
}

func writePlaygroundVideoMediaMetadata(mediaPath string, item *playgroundVideoMediaItem) error {
	data, err := json.MarshalIndent(item, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(mediaPath+".json", data, 0o644)
}

func truncatePlaygroundVideoText(value string, maxRunes int) string {
	value = strings.TrimSpace(value)
	if maxRunes <= 0 {
		return value
	}
	runes := []rune(value)
	if len(runes) <= maxRunes {
		return value
	}
	return string(runes[:maxRunes])
}

func truncateBase64(s string) string {
	const maxKeep = 256
	if len(s) <= maxKeep {
		return s
	}
	return s[:maxKeep] + "..."
}

// prepareCompletedTaskBilling records the final quota before the status write.
// 优先级：1. adaptor.AdjustBillingOnComplete 返回正数 → 使用 adaptor 计算的额度
//
//  2. taskResult.TotalTokens > 0 → 按 token 重算
//  3. 都不满足 → 保持预扣额度不变
func prepareCompletedTaskBilling(ctx context.Context, adaptor TaskPollingAdaptor, task *model.Task, taskResult *relaycommon.TaskInfo) {
	if dto.IsSeedance26Model(task.Properties.OriginModelName) {
		if snapshot := task.PrivateData.BillingContext; snapshot != nil && taskResult.TotalTokens > 0 {
			quota, clamp := common.QuotaFromFloatChecked(float64(taskResult.TotalTokens) * snapshot.ModelRatio)
			if clamp == nil && quota > 0 {
				PrepareTaskBillingAdjustment(task, quota, fmt.Sprintf("Seedance 2.6 视频用量结算：%d tokens", taskResult.TotalTokens))
			}
		}
		return
	}
	// 0. 按次计费的任务不做差额结算
	if bc := task.PrivateData.BillingContext; bc != nil && bc.PerCallBilling {
		logger.LogInfo(ctx, fmt.Sprintf("任务 %s 按次计费，跳过差额结算", task.TaskID))
		return
	}
	// 1. 优先让 adaptor 决定最终额度
	if actualQuota := adaptor.AdjustBillingOnComplete(task, taskResult); actualQuota > 0 {
		PrepareTaskBillingAdjustment(task, actualQuota, "adaptor计费调整")
		return
	}
	// 2. 回退到 token 重算
	if taskResult.TotalTokens > 0 {
		if quota, reason := taskQuotaByTokens(ctx, task, taskResult.TotalTokens); quota > 0 {
			PrepareTaskBillingAdjustment(task, quota, reason)
		}
		return
	}
	// 3. 无调整，保持预扣额度
}

func seedance26UsageTokens(response []byte) int {
	type usage struct {
		CompletionTokens int `json:"completion_tokens"`
		TotalTokens      int `json:"total_tokens"`
	}
	type usageContainer struct {
		Usage usage `json:"usage"`
	}
	var result struct {
		usageContainer
		Data     usageContainer `json:"data"`
		Metadata usageContainer `json:"metadata"`
	}
	if common.Unmarshal(response, &result) != nil {
		return 0
	}
	for _, candidate := range []usage{result.Usage, result.Data.Usage, result.Metadata.Usage} {
		for _, tokens := range []int{candidate.CompletionTokens, candidate.TotalTokens} {
			if tokens > 0 && tokens <= maxTaskTotalTokens {
				return tokens
			}
		}
	}
	return 0
}
