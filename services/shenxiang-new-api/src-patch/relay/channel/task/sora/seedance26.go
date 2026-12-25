package sora

import (
	"bytes"
	"fmt"
	"io"
	"net/url"
	"regexp"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/gin-gonic/gin"
)

const seedance26RequestKey = "seedance26_request"

var seedance26TaskID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)

func validateSeedance26Request(c *gin.Context, info *relaycommon.RelayInfo) *dto.TaskError {
	if !strings.HasPrefix(strings.ToLower(c.GetHeader("Content-Type")), "application/json") {
		return localVideoValidationError("Seedance 2.6 请使用 JSON 格式提交。")
	}
	var body map[string]any
	if common.UnmarshalBodyReusable(c, &body) != nil || body == nil {
		return localVideoValidationError("Seedance 2.6 请求格式无效。")
	}
	for key := range body {
		switch key {
		case "model", "content", "duration", "ratio", "resolution", "generate_audio", "watermark", "output_format", "omni_reference_task_type":
		default:
			return localVideoValidationError("Seedance 2.6 不支持参数 " + key + "。")
		}
	}
	content, ok := body["content"].([]any)
	if !ok || len(content) == 0 || len(content) > 51 {
		return localVideoValidationError("content 必须是包含提示词或参考素材的数组。")
	}
	counts := map[string]int{}
	prompt := ""
	for _, item := range content {
		part, _ := item.(map[string]any)
		kind, role := trimmedString(part["type"]), trimmedString(part["role"])
		if kind == "text" {
			prompt = trimmedString(part["text"])
			if counts[kind] != 0 || prompt == "" || len(part) != 2 {
				return localVideoValidationError("content 只接受一条非空文本提示。")
			}
			part["type"], part["text"] = kind, prompt
			counts[kind]++
			continue
		}
		expectedRole := ""
		switch kind {
		case "image_url":
			expectedRole = "reference_image"
			if role == "first_frame" || role == "last_frame" {
				expectedRole = role
			}
		case "video_url":
			expectedRole = "reference_video"
		case "audio_url":
			expectedRole = "reference_audio"
		}
		media, _ := part[kind].(map[string]any)
		rawURL := trimmedString(media["url"])
		parsed, err := url.ParseRequestURI(rawURL)
		if expectedRole == "" || role != expectedRole || len(part) != 3 || len(media) != 1 ||
			len(rawURL) > 4096 || err != nil || parsed.Scheme != "https" || parsed.User != nil ||
			common.ValidatePublicHTTPURL(rawURL) != nil {
			return localVideoValidationError("参考素材需要匹配的 type、role 和可读取的公开 HTTPS 地址。")
		}
		part["type"], part["role"], media["url"] = kind, role, rawURL
		counts[role]++
	}

	imageLimit, avLimit := 30, 10
	if info.OriginModelName == dto.Seedance26FlashModel {
		imageLimit, avLimit = 10, 5
	}
	hasVideo := counts["reference_video"] > 0
	frames := counts["first_frame"] + counts["last_frame"]
	hasOmni := counts["reference_image"]+counts["reference_video"]+counts["reference_audio"] > 0
	if counts["reference_image"] > imageLimit || counts["reference_video"] > avLimit || counts["reference_audio"] > avLimit {
		return localVideoValidationError("参考素材数量超过该型号的上限。")
	}
	if frames > 0 && (counts["first_frame"] != 1 || counts["last_frame"] > 1 || hasOmni) {
		return localVideoValidationError("首帧或首尾帧模式需要一张首帧、最多一张尾帧，且不能混用全模态参考。")
	}
	duration := -1
	if raw, supplied := body["duration"]; supplied {
		if duration, ok = integerFromAny(raw); !ok || (duration != -1 && (duration < 4 || duration > 30)) {
			return localVideoValidationError("duration 必须是 4–30 秒的整数或 -1。")
		}
	}
	if !hasOmni && frames == 0 && prompt == "" {
		return localVideoValidationError("文生视频需要文本提示。")
	}
	ratio := "adaptive"
	if raw, supplied := body["ratio"]; supplied {
		ratio = trimmedString(raw)
	}
	resolution := "720p"
	if raw, supplied := body["resolution"]; supplied {
		resolution = strings.ToLower(trimmedString(raw))
	}
	if dto.Seedance26TokenRate(info.OriginModelName, resolution, hasVideo) == 0 {
		return localVideoValidationError("该型号不支持所选分辨率。")
	}
	if (frames > 0 && ratio != "adaptive") || dto.Seedance26EstimateTokens(resolution, ratio, duration, hasVideo) == 0 {
		return localVideoValidationError("ratio 无效，首帧和首尾帧模式必须使用 adaptive。")
	}
	if raw, supplied := body["omni_reference_task_type"]; supplied {
		mode := trimmedString(raw)
		if !hasOmni || (mode != "auto" && mode != "reference" && mode != "edit" && mode != "extend") {
			return localVideoValidationError("全模态参考请提供素材，并选择 auto、reference、edit 或 extend。")
		}
		if ((mode == "edit" || mode == "extend") && (!hasVideo || ratio != "adaptive" || prompt == "")) || (mode == "edit" && duration != -1) {
			return localVideoValidationError("编辑或延长需要文字提示、参考视频及 adaptive，编辑还需 duration=-1。")
		}
		body["omni_reference_task_type"] = mode
	}
	for _, name := range []string{"generate_audio", "watermark"} {
		if raw, supplied := body[name]; supplied {
			if _, valid := raw.(bool); !valid {
				return localVideoValidationError(name + " 必须是布尔值。")
			}
		}
	}
	// The unified video endpoint rejects output_format even for its default MP4.
	if format, supplied := body["output_format"]; supplied {
		if trimmedString(format) != "mp4" {
			return localVideoValidationError("Seedance 2.6 当前仅支持 MP4，请省略 output_format 或使用 mp4。")
		}
		delete(body, "output_format")
	}
	if body["generate_audio"] == false {
		return localVideoValidationError("Seedance 2.6 当前不支持关闭音轨，请省略 generate_audio 或使用 true。")
	}
	body["generate_audio"] = true
	body["model"], body["resolution"], body["ratio"], body["duration"] = info.OriginModelName, resolution, ratio, duration
	info.Action = constant.TaskActionGenerate
	c.Set(seedance26RequestKey, body)
	c.Set("task_request", relaycommon.TaskSubmitReq{
		Model: info.OriginModelName, Prompt: prompt, Duration: duration,
		Metadata: map[string]any{"resolution": resolution, "ratio": ratio, "has_video_input": hasVideo},
	})
	return nil
}

func buildSeedance26Request(c *gin.Context, info *relaycommon.RelayInfo) (io.Reader, error) {
	raw, ok := c.Get(seedance26RequestKey)
	body, valid := raw.(map[string]any)
	if !ok || !valid || info.OriginModelName != info.UpstreamModelName {
		return nil, fmt.Errorf("Seedance 2.6 request was not validated")
	}
	data, err := common.Marshal(body)
	return bytes.NewReader(data), err
}
