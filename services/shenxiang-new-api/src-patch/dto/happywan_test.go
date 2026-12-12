package dto

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestHappyWanPromptValidationCountsRunes(t *testing.T) {
	for _, model := range []string{HappyWanModel, HappyWanPrimeModel} {
		for _, test := range []struct {
			length  int
			wantErr bool
		}{
			{length: HappyWanPromptMaxRunes},
			{length: HappyWanPromptMaxRunes + 1, wantErr: true},
		} {
			request := HappyWanRequest{
				Model:      model,
				Prompt:     strings.Repeat("字", test.length),
				Duration:   2,
				Resolution: "480P",
				Ratio:      "16:9",
			}
			err := request.Normalize()
			if test.wantErr {
				require.Error(t, err, "model=%s length=%d", model, test.length)
			} else {
				require.NoError(t, err, "model=%s length=%d", model, test.length)
			}
		}
	}
}
