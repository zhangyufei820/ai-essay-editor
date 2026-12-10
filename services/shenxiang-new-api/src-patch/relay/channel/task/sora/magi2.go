package sora

import (
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/gin-gonic/gin"
)

func validateMagi2VideoRequest(c *gin.Context, info *relaycommon.RelayInfo) *dto.TaskError {
	if !strings.HasPrefix(strings.ToLower(c.GetHeader("Content-Type")), "application/json") {
		return localVideoValidationError("Magi-2 视频请求必须使用 application/json。")
	}
	var body map[string]interface{}
	if err := common.UnmarshalBodyReusable(c, &body); err != nil {
		return localVideoValidationError("Magi-2 视频请求格式无效。")
	}
	for key := range body {
		switch key {
		case "model", "prompt", "duration", "resolution", "aspect_ratio", "ref":
		default:
			return localVideoValidationError("Magi-2 首发仅支持 4 秒、1080p 和 1 张参考图片。")
		}
	}
	if !dto.Magi2PromptValid(trimmedString(body["prompt"])) {
		return localVideoValidationError("Magi-2 提示词必须为 1–25000 字。")
	}
	duration, ok := integerFromAny(body["duration"])
	if !ok || duration != 4 || !strings.EqualFold(trimmedString(body["resolution"]), "1080p") ||
		trimmedString(body["aspect_ratio"]) != "16:9" {
		return localVideoValidationError("Magi-2 首发仅支持 4 秒、16:9、1080p。")
	}
	rawRefs, ok := body["ref"].([]interface{})
	if !ok || len(rawRefs) != 1 {
		return localVideoValidationError("Magi-2 需要且仅接受 1 张参考图片。")
	}
	ref, ok := rawRefs[0].(map[string]interface{})
	if !ok || len(ref) != 2 || trimmedString(ref["type"]) != "image" {
		return localVideoValidationError("Magi-2 参考图片格式无效。")
	}
	imageURL, err := dto.Magi2ReferenceURL(trimmedString(ref["url"]))
	if err != nil {
		return localVideoValidationError(err.Error())
	}
	info.Action = constant.TaskActionGenerate
	request := map[string]interface{}{
		"model":        dto.Magi2Model,
		"prompt":       strings.TrimSpace(trimmedString(body["prompt"])),
		"duration":     4,
		"resolution":   "1080p",
		"aspect_ratio": "16:9",
		"ref":          []map[string]string{{"type": "image", "url": imageURL}},
	}
	c.Set("magi2_request", request)
	c.Set("task_request", relaycommon.TaskSubmitReq{
		Model: dto.Magi2Model, Prompt: request["prompt"].(string), Duration: 4, Seconds: "4",
		Size: "1920x1080", Metadata: map[string]interface{}{"resolution": "1080p", "ratio": "16:9"},
	})
	return nil
}

func normalizeMagi2VideoRequestBody(body map[string]interface{}) map[string]interface{} {
	return map[string]interface{}{
		"model":        dto.Magi2Model,
		"prompt":       trimmedString(body["prompt"]),
		"duration":     4,
		"resolution":   "1080p",
		"aspect_ratio": "16:9",
		"ref":          body["ref"],
	}
}
