package service

import (
	"testing"

	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	"github.com/stretchr/testify/require"
)

func TestHappyWanChecksCompletedOutputAgainstBilledRequest(t *testing.T) {
	task := &model.Task{PrivateData: model.TaskPrivateData{BillingContext: &model.TaskBillingContext{
		OtherRatios: map[string]float64{dto.HappyWanBillingSeconds: 2, dto.HappyWanBillingHeight: 480},
	}}}
	const valid = `{"seconds":"2","size":"480P"}`
	const link = "https://media.example/result.mp4"
	require.True(t, happyWanCompletedOutputMatches(task, []byte(valid), link))
	for _, invalid := range []string{`{"seconds":"1","size":"480P"}`, `{"seconds":2,"size":"720P"}`, `{"size":"480P"}`} {
		require.False(t, happyWanCompletedOutputMatches(task, []byte(invalid), link))
	}
	for _, invalid := range []string{"", "file:///result.mp4", "https://user@media.example/result.mp4"} {
		require.False(t, happyWanCompletedOutputMatches(task, []byte(valid), invalid))
	}
	require.False(t, happyWanCompletedOutputMatches(&model.Task{}, []byte(valid), link))
}
