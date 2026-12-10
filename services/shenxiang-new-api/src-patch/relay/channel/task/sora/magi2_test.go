package sora

import (
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/dto"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestMagi2VideoRequestAcceptsOnlyVerifiedShape(t *testing.T) {
	gin.SetMode(gin.TestMode)
	requestBody := `{"model":"magi-2","prompt":"A cloud drifts past a mountain","duration":4,"resolution":"1080p","aspect_ratio":"16:9","ref":[{"type":"image","url":"https://images.example/subject.png?signature=a"}]}`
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
	require.Equal(t, 4, upstream["duration"])
	require.Equal(t, "1080p", upstream["resolution"])
	require.Equal(t, "16:9", upstream["aspect_ratio"])
	require.Len(t, upstream["ref"], 1)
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
