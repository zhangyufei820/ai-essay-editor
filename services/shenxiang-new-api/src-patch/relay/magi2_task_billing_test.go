package relay

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestMagi2FixedPriceDoesNotApplyDurationRatios(t *testing.T) {
	require.False(t, shouldApplyTaskBillingRatios("magi-2"))
	require.True(t, shouldApplyTaskBillingRatios("sora-2"))
}
