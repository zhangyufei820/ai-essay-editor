package dto

import (
	"errors"
	"net"
	"net/url"
	"strings"
	"unicode/utf8"

	"github.com/shopspring/decimal"
)

const Magi2Model = "magi-2"
const Magi2BaseURL = "https://api.tu-zi.com"
const Magi2ChannelTag = "xingren-tuzi-magi-2-video"
const Magi2PriceVersion = "magi-2-cny-20261210"
const Magi2PriceCNY = "2.464"
const Magi2BillingSeconds = "magi2_seconds"
const Magi2BillingWidth = "magi2_width"
const Magi2BillingHeight = "magi2_height"

func IsMagi2Model(name string) bool {
	return strings.EqualFold(strings.TrimSpace(name), Magi2Model)
}

func Magi2OutputCNY() decimal.Decimal {
	return decimal.RequireFromString(Magi2PriceCNY)
}

func Magi2Quota(price decimal.Decimal, exchange, quotaPerUnit float64) int {
	return int(price.Mul(decimal.NewFromFloat(quotaPerUnit)).
		Div(decimal.NewFromFloat(exchange)).Round(0).IntPart())
}

func Magi2ReferenceURL(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if len(raw) > 4096 {
		return "", errors.New("Magi-2 参考图片地址过长")
	}
	parsed, err := url.Parse(raw)
	if err != nil || parsed == nil || parsed.Scheme != "https" || parsed.Hostname() == "" || parsed.User != nil {
		return "", errors.New("Magi-2 参考图片必须使用公开的 HTTPS 地址")
	}
	host := strings.ToLower(strings.TrimSuffix(parsed.Hostname(), "."))
	if host == "localhost" || strings.HasSuffix(host, ".localhost") || strings.HasSuffix(host, ".local") {
		return "", errors.New("Magi-2 参考图片地址不可用")
	}
	if ip := net.ParseIP(host); ip != nil && (ip.IsPrivate() || ip.IsLoopback() || ip.IsLinkLocalUnicast() || ip.IsUnspecified()) {
		return "", errors.New("Magi-2 参考图片地址不可用")
	}
	return parsed.String(), nil
}

func Magi2PromptValid(prompt string) bool {
	prompt = strings.TrimSpace(prompt)
	return prompt != "" && utf8.RuneCountInString(prompt) <= 25000
}
