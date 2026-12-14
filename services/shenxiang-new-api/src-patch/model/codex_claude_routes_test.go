package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/stretchr/testify/require"
)

func TestCodexClaudeSelectsOnlyVerifiedSameModelFallback(t *testing.T) {
	db := withAbilityCircuitDB(t)
	require.NoError(t, db.Exec("ALTER TABLE channels ADD COLUMN type INTEGER NOT NULL DEFAULT 1").Error)
	require.NoError(t, db.Exec("ALTER TABLE channels ADD COLUMN key TEXT").Error)

	original := codexClaudeRoutes
	t.Cleanup(func() { codexClaudeRoutes = original })
	const modelName = "claude-opus-5-5"
	primary, ok := CodexClaudeRouteForModel(modelName)
	require.True(t, ok)
	fallback := primary
	fallback.ChannelTag = "fixture-verified-claude-fallback"
	fallback.ChannelType = constant.ChannelTypeAnthropic
	codexClaudeRoutes = append(CodexClaudeRoutes(), fallback)

	for _, candidate := range []struct {
		id       int
		tag      string
		kind     int
		priority int
	}{
		{701, primary.ChannelTag, primary.ChannelType, 20},
		{702, fallback.ChannelTag, fallback.ChannelType, 10},
		{703, "fixture-unverified-channel", constant.ChannelTypeOpenAI, 100},
		{704, fallback.ChannelTag, constant.ChannelTypeOpenAI, 30},
		{705, "xingren-claude-aihub-s013-max", constant.ChannelTypeOpenAI, -20},
	} {
		require.NoError(t, db.Exec(
			`INSERT INTO channels (id, status, "group", tag, type) VALUES (?, ?, ?, ?, ?)`,
			candidate.id, common.ChannelStatusEnabled, primary.Group, candidate.tag, candidate.kind,
		).Error)
		require.NoError(t, db.Exec(
			`INSERT INTO abilities ("group", model, channel_id, enabled, priority, weight, tag) VALUES (?, ?, ?, 1, ?, 1, ?)`,
			primary.Group, modelName, candidate.id, candidate.priority, candidate.tag,
		).Error)
	}

	channel, err := SelectLiveChannelForGroupModel(primary.Group, modelName, "/v1/responses", nil, 0)
	require.NoError(t, err)
	require.NotNil(t, channel)
	require.Equal(t, 701, channel.Id)
	channel, err = SelectLiveChannelForGroupModel(primary.Group, modelName, "/v1/responses", []int{701}, 0)
	require.NoError(t, err)
	require.NotNil(t, channel)
	require.Equal(t, 702, channel.Id)
	channel, err = SelectLiveChannelForGroupModel(primary.Group, modelName, "/v1/responses", []int{701, 702}, 0)
	require.NoError(t, err)
	require.NotNil(t, channel)
	require.Equal(t, 705, channel.Id)
	channel, err = SelectLiveChannelForGroupModel(primary.Group, modelName, "/v1/responses", []int{701, 702, 705}, 0)
	require.NoError(t, err)
	require.Nil(t, channel)
}
