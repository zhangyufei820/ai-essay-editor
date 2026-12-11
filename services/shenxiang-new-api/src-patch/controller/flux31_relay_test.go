package controller

import (
	"bytes"
	"encoding/json"
	"image"
	"image/png"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/dto"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestFlux31ValidatesEditBeforeBilling(t *testing.T) {
	var imageBytes bytes.Buffer
	require.NoError(t, png.Encode(&imageBytes, image.NewGray(image.Rect(0, 0, 32, 32))))
	for _, tc := range []struct {
		name           string
		fields         []string
		responseFormat string
		valid          bool
	}{
		{"stored reference", []string{"image"}, "b64_json", true},
		{"array spelling", []string{"image[]"}, "b64_json", true},
		{"empty", nil, "b64_json", false},
		{"two", []string{"image", "image"}, "b64_json", false},
		{"mask", []string{"image", "mask"}, "b64_json", false},
		{"unsupported format", []string{"image"}, "url", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var body bytes.Buffer
			writer := multipart.NewWriter(&body)
			require.NoError(t, writer.WriteField("response_format", tc.responseFormat))
			for _, field := range tc.fields {
				part, err := writer.CreateFormFile(field, "disk.png")
				require.NoError(t, err)
				_, err = part.Write(imageBytes.Bytes())
				require.NoError(t, err)
			}
			require.NoError(t, writer.Close())
			ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
			ctx.Request = httptest.NewRequest("POST", "/pg/images/edits", bytes.NewReader(body.Bytes()))
			ctx.Request.Header.Set("Content-Type", writer.FormDataContentType())
			req := dto.ImageRequest{Model: dto.Flux31Model, Prompt: "edit", Size: "1536x1024"}
			err := validateFlux31Request(ctx, &req, relayconstant.RelayModeImagesEdits)
			if tc.valid {
				require.NoError(t, err)
			} else {
				require.Error(t, err)
			}
		})
	}
}

func TestFlux31RejectsInvalidSizeOrAspect(t *testing.T) {
	for _, req := range []dto.ImageRequest{
		{Prompt: "test", Size: "4096x4096"},
		{Prompt: "test", Size: "1024x1536", AspectRatio: "3:2"},
	} {
		require.Error(t, dto.ValidateFlux31ImageRequest(&req))
	}
	req := dto.ImageRequest{Prompt: "test", AspectRatio: "2:3"}
	require.NoError(t, dto.ValidateFlux31ImageRequest(&req))
	require.Equal(t, "1024x1536", req.Size)
}

func TestFlux31EditFromWorkshopStoredUpload(t *testing.T) {
	t.Setenv("PLAYGROUND_MEDIA_CACHE_DIR", t.TempDir())
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx.Set("id", 23)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/pg/images/tasks/edits", nil)
	ctx.Request.Header.Set("Content-Type", gin.MIMEJSON)
	item, err := writePlaygroundMedia(ctx, playgroundMediaCacheRequest{
		Kind: "image", Model: dto.Flux31Model, Workflow: "image_edit",
		Metadata: map[string]interface{}{"public_reference": true},
	}, bytes.NewReader(testPlaygroundUploadPNG(t)), ".png", playgroundMediaDefaultImageBytes)
	require.NoError(t, err)
	body, err := json.Marshal(gin.H{
		"model": dto.Flux31Model, "prompt": "change blue to red", "group": "default",
		"n": 1, "response_format": "b64_json", "size": "1536x1024",
		"image_urls": []string{item.URL},
	})
	require.NoError(t, err)
	materialized, contentType, changed, _, err := materializePlaygroundStoredImageEdit(ctx, body)
	require.NoError(t, err)
	require.True(t, changed)
	require.NoError(t, replacePlaygroundRequestBody(ctx, materialized, contentType))
	req := dto.ImageRequest{}
	require.NoError(t, parsePlaygroundImageTaskRequest(ctx, &req))
	require.NoError(t, validateFlux31Request(ctx, &req, relayconstant.RelayModeImagesEdits))
	require.Equal(t, "1536x1024", req.Size)
}
