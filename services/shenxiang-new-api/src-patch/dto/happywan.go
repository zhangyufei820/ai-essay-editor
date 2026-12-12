package dto

import (
	"errors"
	"strings"
	"unicode/utf8"

	"github.com/shopspring/decimal"
)

const HappyWanModel = "happywan"
const HappyWanPrimeModel = "happywan-prime"
const HappyWanPromptMaxRunes = 25000
const HappyWanBaseURL = "https://api.tu-zi.com"
const HappyWanPriceVersion = "happywan-cny-20261210"
const HappyWanBillingSeconds = "happywan_seconds"
const HappyWanBillingHeight = "happywan_height"

type HappyWanRequest struct {
	Model           string   `json:"model"`
	Prompt          string   `json:"prompt"`
	Duration        int      `json:"duration"`
	Resolution      string   `json:"resolution"`
	Ratio           string   `json:"ratio"`
	FirstFrame      string   `json:"first_frame,omitempty"`
	LastFrame       string   `json:"last_frame,omitempty"`
	ReferenceImages []string `json:"reference_images,omitempty"`
	Audio           *bool    `json:"audio,omitempty"`
	Watermark       *bool    `json:"watermark,omitempty"`
}

func IsHappyWanModel(name string) bool {
	return name == HappyWanModel || name == HappyWanPrimeModel
}

func HappyWanChannelTag(model string) string {
	return "xingren-tuzi-" + model + "-video"
}

func HappyWanOutputHeight(resolution string) int {
	switch resolution {
	case "480P":
		return 480
	case "720P":
		return 720
	case "1080P":
		return 1080
	default:
		return 0
	}
}

func (request *HappyWanRequest) Normalize() error {
	request.Prompt = strings.TrimSpace(request.Prompt)
	if request.Prompt == "" || utf8.RuneCountInString(request.Prompt) > HappyWanPromptMaxRunes {
		return errors.New("HappyWan 提示词必须为 1–25000 字")
	}
	if request.Duration < 2 || request.Duration > 45 {
		return errors.New("HappyWan 时长必须为 2–45 秒整数")
	}
	request.Resolution = strings.ToUpper(strings.TrimSpace(request.Resolution))
	if _, ok := HappyWanOutputCNYPerSecond(request.Model, request.Resolution); !ok {
		return errors.New("HappyWan 分辨率仅支持 480P、720P 或 1080P")
	}
	request.Ratio = strings.TrimSpace(request.Ratio)
	switch request.Ratio {
	case "21:9", "16:9", "4:3", "1:1", "3:4", "9:16":
	default:
		return errors.New("HappyWan 需要指定支持的画面比例")
	}
	if len(request.ReferenceImages) > 50 {
		return errors.New("HappyWan 最多可使用 50 张参考图片")
	}
	if (request.FirstFrame != "" || request.LastFrame != "") && len(request.ReferenceImages) > 0 {
		return errors.New("HappyWan 首尾帧和参考图不能混用")
	}
	for _, frame := range []string{request.FirstFrame, request.LastFrame} {
		if frame != "" {
			if _, err := Magi2ReferenceURL(frame); err != nil {
				return errors.New("HappyWan 帧图片需要公开的 HTTPS 地址")
			}
		}
	}
	for _, ref := range request.ReferenceImages {
		if _, err := Magi2ReferenceURL(ref); err != nil {
			return errors.New("HappyWan 参考图片需要公开的 HTTPS 地址")
		}
	}
	return nil
}

func HappyWanOutputCNYPerSecond(model, resolution string) (decimal.Decimal, bool) {
	var multiple int64
	switch resolution {
	case "480P":
		multiple = 1
	case "720P":
		multiple = 2
	case "1080P":
		multiple = 4
	default:
		return decimal.Zero, false
	}
	switch model {
	case HappyWanModel:
		return decimal.New(multiple*330, -3), true
	case HappyWanPrimeModel:
		return decimal.New(multiple*495, -3), true
	default:
		return decimal.Zero, false
	}
}

func HappyWanQuota(price decimal.Decimal, exchange, quotaPerUnit float64) int {
	return int(price.Mul(decimal.NewFromFloat(quotaPerUnit)).
		Div(decimal.NewFromFloat(exchange)).Round(0).IntPart())
}
