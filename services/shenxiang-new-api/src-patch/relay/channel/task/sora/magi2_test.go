package sora

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/dto"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestMagi2VideoRequestAcceptsOnlyVerifiedShape(t *testing.T) {
	gin.SetMode(gin.TestMode)
	for _, test := range []struct {
		duration int
		ratio    string
		size     string
	}{
		{4, "16:9", "1920x1080"},
		{6, "9:16", "1080x1920"},
	} {
		requestBody := fmt.Sprintf(`{"model":"magi-2","prompt":"A cloud drifts past a mountain","duration":%d,"resolution":"1080p","aspect_ratio":"%s","ref":[{"type":"image","url":"https://images.example/subject.png?signature=a"}]}`, test.duration, test.ratio)
		context, _ := gin.CreateTestContext(httptest.NewRecorder())
		context.Request = httptest.NewRequest("POST", "/v1/videos", strings.NewReader(requestBody))
		context.Request.Header.Set("Content-Type", "application/json")
		info := &relaycommon.RelayInfo{TaskRelayInfo: &relaycommon.TaskRelayInfo{}}
		require.Nil(t, validateMagi2VideoRequest(context, info))
		require.Equal(t, "generate", info.Action)
		request, ok := context.Get("magi2_request")
		require.True(t, ok)
		upstream := normalizeMagi2VideoRequestBody(request.(map[string]interface{}))
		require.Equal(t, dto.Magi2Model, upstream["model"])
		require.Equal(t, test.duration, upstream["duration"])
		require.Equal(t, "1080p", upstream["resolution"])
		require.Equal(t, test.ratio, upstream["aspect_ratio"])
		require.Len(t, upstream["ref"], 1)
		billing, err := relaycommon.GetTaskRequest(context)
		require.NoError(t, err)
		require.Equal(t, test.duration, billing.Duration)
		require.Equal(t, test.size, billing.Size)
		require.Equal(t, test.ratio, billing.Metadata["ratio"])
	}
}

func TestMagi2FixedPriceDoesNotExposeDurationRatios(t *testing.T) {
	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest("POST", "/v1/videos", nil)
	info := &relaycommon.RelayInfo{OriginModelName: dto.Magi2Model}
	require.Empty(t, (&TaskAdaptor{}).EstimateBilling(c, info))
}

func TestMagi2VideoRequestRejectsUnsupportedOptionsAndMissingReferences(t *testing.T) {
	gin.SetMode(gin.TestMode)
	for _, body := range []string{
		`{"model":"magi-2","prompt":"Cloud","duration":5,"resolution":"1080p","aspect_ratio":"16:9","ref":[{"type":"image","url":"https://images.example/x.png"}]}`,
		`{"model":"magi-2","prompt":"Cloud","duration":4,"resolution":"1080p","aspect_ratio":"16:9","ref":[]}`,
		`{"model":"magi-2","prompt":"Cloud","duration":4,"resolution":"720p","aspect_ratio":"16:9","ref":[{"type":"image","url":"https://images.example/x.png"}]}`,
		`{"model":"magi-2","prompt":"Cloud","duration":4,"resolution":"1080p","aspect_ratio":"16:9","ref":[{"type":"image","url":"https://images.example/x.png"}],"seed":1}`,
	} {
		context, _ := gin.CreateTestContext(httptest.NewRecorder())
		context.Request = httptest.NewRequest("POST", "/v1/videos", strings.NewReader(body))
		context.Request.Header.Set("Content-Type", "application/json")
		err := validateMagi2VideoRequest(context, &relaycommon.RelayInfo{})
		require.NotNil(t, err)
	}
}

func TestMagi2VideoRequestEnforcesFifteenThousandRuneLimit(t *testing.T) {
	gin.SetMode(gin.TestMode)
	for _, test := range []struct {
		length   int
		rejected bool
	}{
		{length: dto.Magi2PromptMaxRunes},
		{length: dto.Magi2PromptMaxRunes + 1, rejected: true},
	} {
		body, err := json.Marshal(map[string]interface{}{
			"model":        dto.Magi2Model,
			"prompt":       strings.Repeat("字", test.length),
			"duration":     4,
			"resolution":   "1080p",
			"aspect_ratio": "16:9",
			"ref":          []map[string]string{{"type": "image", "url": "https://images.example/subject.png"}},
		})
		require.NoError(t, err)

		context, _ := gin.CreateTestContext(httptest.NewRecorder())
		context.Request = httptest.NewRequest("POST", "/v1/videos", strings.NewReader(string(body)))
		context.Request.Header.Set("Content-Type", "application/json")
		t.Cleanup(func() { common.CleanupBodyStorage(context) })
		info := &relaycommon.RelayInfo{TaskRelayInfo: &relaycommon.TaskRelayInfo{}}
		taskErr := validateMagi2VideoRequest(context, info)
		if test.rejected {
			require.NotNil(t, taskErr, "length=%d", test.length)
		} else {
			require.Nil(t, taskErr, "length=%d", test.length)
		}
	}
}
