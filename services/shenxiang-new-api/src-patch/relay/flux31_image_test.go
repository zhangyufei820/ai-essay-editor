package relay

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/png"
	"image/jpeg"
	"testing"

	"github.com/QuantumNous/new-api/dto"
	"github.com/stretchr/testify/require"
)

func TestFlux31RequiresOneCompleteSquareImage(t *testing.T) {
	makeJPEG := func(width, height int) []byte {
		var img bytes.Buffer
		require.NoError(t, jpeg.Encode(&img, image.NewGray(image.Rect(0, 0, width, height)), nil))
		return img.Bytes()
	}
	square := makeJPEG(1024, 1024)
	valid := dto.ImageData{B64Json: base64.StdEncoding.EncodeToString(square)}
	var pngImage bytes.Buffer
	require.NoError(t, png.Encode(&pngImage, image.NewGray(image.Rect(0, 0, 1024, 1024))))
	for _, tc := range []struct {
		name  string
		items []dto.ImageData
		ok    bool
	}{
		{"valid", []dto.ImageData{valid}, true},
		{"PNG format", []dto.ImageData{{B64Json: base64.StdEncoding.EncodeToString(pngImage.Bytes())}}, false},
		{"empty", nil, false},
		{"two", []dto.ImageData{valid, valid}, false},
		{"url only", []dto.ImageData{{Url: "https://example.org/image.jpg"}}, false},
		{"bad dimensions", []dto.ImageData{{B64Json: base64.StdEncoding.EncodeToString(makeJPEG(512, 512))}}, false},
		{"truncated image", []dto.ImageData{{B64Json: base64.StdEncoding.EncodeToString(square[:len(square)/2])}}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			body, err := json.Marshal(dto.ImageResponse{Data: tc.items})
			require.NoError(t, err)
			result, err := flux31ImageResult(body)
			if tc.ok {
				require.NoError(t, err)
				require.Equal(t, []dto.ImageData{valid}, result.Data)
			} else {
				require.Error(t, err)
			}
		})
	}
}
