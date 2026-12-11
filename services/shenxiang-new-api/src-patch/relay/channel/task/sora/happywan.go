package sora

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/gin-gonic/gin"
)

func validateHappyWanRequest(c *gin.Context, info *relaycommon.RelayInfo) *dto.TaskError {
	if c.ContentType() != "application/json" {
		return localVideoValidationError("HappyWan 请求必须使用 application/json。")
	}
	var body json.RawMessage
	if err := common.UnmarshalBodyReusable(c, &body); err != nil {
		return localVideoValidationError("HappyWan 请求格式无效。")
	}
	decoder := json.NewDecoder(bytes.NewReader(body))
	decoder.DisallowUnknownFields()
	var request dto.HappyWanRequest
	if err := decoder.Decode(&request); err != nil || request.Model != info.OriginModelName {
		return localVideoValidationError("HappyWan 请求含不支持的字段或参数类型。")
	}
	if err := request.Normalize(); err != nil {
		return localVideoValidationError(err.Error())
	}
	c.Set("happywan_request", request)
	info.Action = constant.TaskActionGenerate
	c.Set("task_request", relaycommon.TaskSubmitReq{
		Model: request.Model, Prompt: request.Prompt, Duration: request.Duration,
		Seconds: strconv.Itoa(request.Duration), Size: request.Resolution,
		Metadata: map[string]interface{}{"resolution": request.Resolution, "ratio": request.Ratio},
	})
	return nil
}

func buildHappyWanRequestBody(c *gin.Context, info *relaycommon.RelayInfo) (io.Reader, error) {
	value, _ := c.Get("happywan_request")
	request, ok := value.(dto.HappyWanRequest)
	if !ok || request.Model != info.UpstreamModelName {
		return nil, errors.New("invalid HappyWan channel model")
	}
	body, err := common.Marshal(request)
	if err != nil {
		return nil, err
	}
	return bytes.NewReader(body), nil
}
