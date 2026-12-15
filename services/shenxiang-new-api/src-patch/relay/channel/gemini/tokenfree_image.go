package gemini

import (
	"context"
	"encoding/base64"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/dto"
)

const tokenfreeImageMaxBytes = 40 << 20

var tokenfreeImageClient = &http.Client{
	Timeout: 45 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	},
}

func tokenfreeDownloadURL(raw string) (*url.URL, error) {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.Host != "d.tokenfree.dev" ||
		u.User != nil || u.Fragment != "" || !strings.HasPrefix(u.Path, "/downloads/") || strings.Contains(u.Path, "..") ||
		u.Query().Get("token") == "" {
		return nil, errors.New("图片下载地址无效")
	}
	return u, nil
}

func downloadTokenfreeImage(ctx context.Context, rawURL string) ([]byte, error) {
	u, err := tokenfreeDownloadURL(rawURL)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, errors.New("图片下载地址无效")
	}
	resp, err := tokenfreeImageClient.Do(req)
	if err != nil {
		return nil, errors.New("图片下载失败")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK || resp.ContentLength > tokenfreeImageMaxBytes {
		return nil, errors.New("图片下载失败")
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, tokenfreeImageMaxBytes+1))
	if err != nil || len(data) == 0 || len(data) > tokenfreeImageMaxBytes {
		return nil, errors.New("图片下载失败")
	}
	return data, nil
}

func hydrateTokenfreeImage(ctx context.Context, response *dto.GeminiChatResponse, download func(context.Context, string) ([]byte, error)) error {
	var output *dto.GeminiPart
	for i := range response.Candidates {
		parts := response.Candidates[i].Content.Parts
		for j := range parts {
			part := &parts[j]
			if part.Thought || (part.FileData == nil && part.InlineData == nil) {
				continue
			}
			if output != nil || (part.FileData != nil && part.InlineData != nil) {
				return errors.New("banana 3特价未返回唯一图片")
			}
			output = part
		}
	}
	if output == nil {
		return errors.New("banana 3特价未返回图片")
	}
	if output.FileData == nil {
		return nil
	}
	file := output.FileData
	if file.MimeType != "image/jpeg" && file.MimeType != "image/png" {
		return errors.New("banana 3特价返回了不支持的图片格式")
	}
	data, err := download(ctx, file.FileUri)
	if err != nil {
		return err
	}
	output.InlineData = &dto.GeminiInlineData{MimeType: file.MimeType, Data: base64.StdEncoding.EncodeToString(data)}
	output.FileData = nil
	return nil
}
