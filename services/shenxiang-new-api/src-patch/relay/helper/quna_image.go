package helper

import (
	"errors"
	"fmt"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/dto"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/gin-gonic/gin"
	_ "golang.org/x/image/webp"
)

func ValidateQunaImageRequest(c *gin.Context, request *dto.ImageRequest, mode int) error {
	if request == nil || !dto.IsQunaImageModel(request.Model) {
		return errors.New("请使用图片生成或编辑接口")
	}
	switch mode {
	case relayconstant.RelayModeImagesGenerations:
		if c.ContentType() != gin.MIMEJSON {
			return errors.New("文生图请使用 JSON")
		}
		var fields map[string]any
		if err := common.UnmarshalBodyReusable(c, &fields); err != nil {
			return errors.New("图片请求格式无效")
		}
		for field, value := range fields {
			switch field {
			case "model", "prompt", "size", "group":
				if _, ok := value.(string); !ok {
					return errors.New("图片请求参数格式无效")
				}
			case "response_format":
				if value != "b64_json" {
					return errors.New("response_format 仅支持 b64_json")
				}
			case "n":
				// The shared OpenAI parser substitutes one for explicit zero or null.
				if value != float64(1) {
					return errors.New("每次限生成一张图片")
				}
			default:
				return errors.New("图片请求包含不支持的参数")
			}
		}
	case relayconstant.RelayModeImagesEdits:
		if c.ContentType() != gin.MIMEMultipartPOSTForm {
			return errors.New("编辑需要使用 multipart 的 image 字段上传参考图")
		}
		form := c.Request.MultipartForm
		if form == nil {
			parsed, err := common.ParseMultipartFormReusable(c)
			if err != nil {
				return errors.New("参考图表单无效")
			}
			form = parsed
			defer form.RemoveAll()
		}
		for field, values := range form.Value {
			if len(values) != 1 {
				return errors.New("图片编辑参数重复")
			}
			switch field {
			case "model", "prompt", "size", "group":
			case "response_format":
				if values[0] != "b64_json" {
					return errors.New("response_format 仅支持 b64_json")
				}
			case "n":
				if values[0] != "1" {
					return errors.New("每次限生成一张图片")
				}
			default:
				return errors.New("图片编辑包含不支持的参数")
			}
		}
		files := form.File["image"]
		if len(form.File) != 1 || len(files) != 1 || files[0].Size <= 0 || files[0].Size > dto.QunaImageReferenceMax {
			return errors.New("编辑支持一张不超过 20MB 的参考图")
		}
		file, err := files[0].Open()
		if err != nil {
			return errors.New("参考图读取失败")
		}
		defer file.Close()
		config, format, err := image.DecodeConfig(file)
		if err != nil || config.Width <= 0 || config.Height <= 0 || (format != "png" && format != "jpeg" && format != "webp") {
			return errors.New("参考图支持 PNG、JPEG、WebP")
		}
	default:
		return errors.New("请使用图片生成或编辑接口")
	}
	if strings.TrimSpace(request.Prompt) == "" {
		return errors.New("请输入图片提示词")
	}
	size := dto.QunaImageSize(request.Size)
	if size.X == 0 && request.Size != "auto" {
		return errors.New("请使用 auto 或合法的宽×高，最大边 3840 像素，宽高为 16 的倍数，长短边比例不超过 3:1，总像素为 655360–8294400")
	}
	if size.X != 0 {
		request.Size = fmt.Sprintf("%dx%d", size.X, size.Y)
	}
	return nil
}
