package controller

import (
	"errors"
	"io"
	"net/http"
	"net/url"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/gin-gonic/gin"
)

func validateFlux31Request(c *gin.Context, request *dto.ImageRequest, mode int) error {
	if request == nil {
		return errors.New("FLUX 3.1 请使用图片生成或编辑接口")
	}
	switch mode {
	case relayconstant.RelayModeImagesGenerations:
		if c.ContentType() != gin.MIMEJSON {
			return errors.New("FLUX 3.1 文生图请使用 JSON")
		}
	case relayconstant.RelayModeImagesEdits:
		if c.ContentType() != gin.MIMEMultipartPOSTForm {
			return errors.New("FLUX 3.1 编辑请使用 multipart 上传一张参考图")
		}
		form := c.Request.MultipartForm
		if form == nil {
			parsed, err := common.ParseMultipartFormReusable(c)
			if err != nil {
				return errors.New("FLUX 3.1 参考图表单无效")
			}
			defer parsed.RemoveAll()
			form = parsed
		}
		values := url.Values(form.Value)
		for key, entries := range values {
			switch key {
			case "model", "prompt", "n", "size", "aspect_ratio", "response_format", "group":
				if len(entries) != 1 {
					return errors.New("FLUX 3.1 编辑参数重复")
				}
			default:
				return errors.New("FLUX 3.1 编辑包含未经支持的参数")
			}
		}
		if n := values.Get("n"); n != "" && n != "1" {
			return errors.New("FLUX 3.1 每次限一张图片")
		}
		request.AspectRatio = values.Get("aspect_ratio")
		request.ResponseFormat = values.Get("response_format")
		inputs := form.File["image"]
		if len(inputs) == 0 {
			inputs = form.File["image[]"]
		}
		if len(form.File) != 1 || len(inputs) != 1 || inputs[0].Size <= 0 || inputs[0].Size > playgroundMediaDefaultImageBytes {
			return errors.New("FLUX 3.1 编辑支持一张不超过 20MB 的参考图")
		}
		file, err := inputs[0].Open()
		if err != nil {
			return errors.New("FLUX 3.1 参考图读取失败")
		}
		defer file.Close()
		var header [512]byte
		count, err := io.ReadFull(file, header[:])
		if err != nil && err != io.ErrUnexpectedEOF {
			return errors.New("FLUX 3.1 参考图读取失败")
		}
		switch http.DetectContentType(header[:count]) {
		case "image/png", "image/jpeg", "image/webp":
		default:
			return errors.New("FLUX 3.1 参考图支持 PNG、JPEG、WebP")
		}
	default:
		return errors.New("FLUX 3.1 请使用图片生成或编辑接口")
	}
	return dto.ValidateFlux31ImageRequest(request)
}

func isFlux31RelayChannel(channel *model.Channel) bool {
	if channel == nil || channel.Type != constant.ChannelTypeOpenAI || channel.GetTag() != dto.Flux31ChannelTag ||
		channel.GetBaseURL() != dto.Flux31BaseURL ||
		len(channel.GetParamOverride()) != 0 || len(channel.GetHeaderOverride()) != 0 ||
		channel.GetSetting().PassThroughBodyEnabled {
		return false
	}
	return channel.GetModelMapping() == "" || channel.GetModelMapping() == "{}"
}
