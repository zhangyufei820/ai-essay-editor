package dto

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestMagi2PriceUsesCNYAndFixed1xTaskQuota(t *testing.T) {
	price, err := Magi2OutputCNY(4)
	require.NoError(t, err)
	require.Equal(t, "2.464", price.String())
	require.Equal(t, 168767, Magi2Quota(price, 7.3, 500000))
	price, err = Magi2OutputCNY(6)
	require.NoError(t, err)
	require.Equal(t, "3.696", price.String())
	require.Equal(t, 253151, Magi2Quota(price, 7.3, 500000))
	_, err = Magi2OutputCNY(5)
	require.Error(t, err)
}

func TestMagi2ReferenceURLRequiresPublicHTTPSAddress(t *testing.T) {
	for _, value := range []string{
		"http://images.example/image.png",
		"https://localhost/image.png",
		"https://127.0.0.1/image.png",
		"https://user:pass@images.example/image.png",
	} {
		_, err := Magi2ReferenceURL(value)
		require.Error(t, err, value)
	}
	got, err := Magi2ReferenceURL("https://images.example/image.png?token=signature")
	require.NoError(t, err)
	require.Equal(t, "https://images.example/image.png?token=signature", got)
}

func TestMagi2PromptValidationCountsRunes(t *testing.T) {
	require.True(t, Magi2PromptValid("一条河流穿过草地"))
	require.False(t, Magi2PromptValid("  "))
	require.True(t, Magi2PromptValid(string(make([]rune, Magi2PromptMaxRunes))))
	require.False(t, Magi2PromptValid(string(make([]rune, Magi2PromptMaxRunes+1))))
}
