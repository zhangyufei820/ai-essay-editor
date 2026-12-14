package controller

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"github.com/QuantumNous/new-api/service"
	"image"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relay"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestQunaImageRouteScopeAndFallback(t *testing.T) {
	base, tag, mapping := dto.QunaImageBaseURL, "quna-image-v1-25", `{"gpt-image-2.5-special":"gpt-image-2.5-超分"}`
	ch := &model.Channel{Id: 42, Type: constant.ChannelTypeOpenAI, Status: common.ChannelStatusEnabled, BaseURL: &base, Tag: &tag, ModelMapping: &mapping, Group: "internal"}
	info := &relaycommon.RelayInfo{UserId: 1, TokenId: 4, OriginModelName: dto.QunaImage25Model}
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", nil)
	c.Set("token_name", "星人图像生成令牌")
	require.False(t, qunaImageChannelAllowed(c, info, ch))
	c.Set("specific_channel_id", "42")
	require.True(t, qunaImageChannelAllowed(c, info, ch))
	info.UserId = 12
	require.False(t, qunaImageChannelAllowed(c, info, ch))
	c.Set(relay.QunaImageCanFallbackKey, true)
	require.False(t, canFallbackQunaImage(c, 2))
	ch.Group = "default,standard,pro,code,internal"
	ch.Models = info.OriginModelName
	require.True(t, qunaImageChannelAllowed(c, info, ch))
	require.False(t, ch.IsQunaImageChannel(dto.QunaImage26Model))
	mapping = `{"gpt-image-2.5-special":"gpt-image-2.6-超分"}`
	require.False(t, qunaImageChannelAllowed(c, info, ch))
	c, _ = gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/pg/images/edits", nil)
	require.False(t, canFallbackQunaImage(c, 2))
	c.Set(relay.QunaImageCanFallbackKey, true)
	require.True(t, canFallbackQunaImage(c, 1))
	require.False(t, canFallbackQunaImage(c, 0))
	require.False(t, canRetryPlaygroundImageTaskFailure(&playgroundImageTaskPayload{Model: info.OriginModelName, RequestFile: "request"}, 0, "timeout", 504))
}

func TestQunaImageWorkshopStoredEdit(t *testing.T) {
	t.Setenv("PLAYGROUND_MEDIA_CACHE_DIR", t.TempDir())
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx.Set("id", 1)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/pg/images/tasks/edits", nil)
	ctx.Request.Header.Set("Content-Type", gin.MIMEJSON)
	name := dto.QunaImage26Model
	policy := playgroundMediaPolicyFor(name, "image_edit")
	require.Equal(t, 1, policy.MaxImages)
	require.Equal(t, int64(dto.QunaImageReferenceMax), policy.MaxImageBytes)
	item, err := writePlaygroundMedia(ctx, playgroundMediaCacheRequest{Kind: "image", Model: name, Workflow: "image_edit", Metadata: map[string]interface{}{"public_reference": true}}, bytes.NewReader(testPlaygroundUploadPNG(t)), ".png", playgroundMediaDefaultImageBytes)
	require.NoError(t, err)
	fields := gin.H{"model": name, "prompt": "change blue to red", "group": "default", "n": 1, "response_format": "b64_json", "size": "3840x2160", "image_urls": []string{item.URL, item.URL}}
	body, err := json.Marshal(fields)
	require.NoError(t, err)
	_, _, _, status, err := materializePlaygroundStoredImageEdit(ctx, body)
	require.Error(t, err)
	require.Equal(t, http.StatusRequestEntityTooLarge, status)
	fields["image_urls"] = []string{item.URL}
	body, err = json.Marshal(fields)
	require.NoError(t, err)
	materialized, contentType, changed, _, err := materializePlaygroundStoredImageEdit(ctx, body)
	require.NoError(t, err)
	require.True(t, changed)
	require.NoError(t, replacePlaygroundRequestBody(ctx, materialized, contentType))
	req := dto.ImageRequest{}
	require.NoError(t, parsePlaygroundImageTaskRequest(ctx, &req))
	require.NoError(t, helper.ValidateQunaImageRequest(ctx, &req, relayconstant.Path2RelayMode("/pg/images/edits")))
	require.Equal(t, "3840x2160", req.Size)
}

func TestQunaImageFallbackReservesOnceAndRefundsOnFailure(t *testing.T) {
	for _, succeed := range []bool{true, false} {
		name := "exhausted"
		if succeed {
			name = "third route succeeds"
		}
		t.Run(name, func(t *testing.T) {
			oldDB, oldCache := model.DB, common.MemoryCacheEnabled
			t.Cleanup(func() {
				common.MemoryCacheEnabled = oldCache
				if oldCache && oldDB != nil {
					model.InitChannelCache()
				}
			})
			db := setupSeedreamReconcileTest(t)
			require.NoError(t, db.AutoMigrate(&model.Channel{}, &model.Ability{}))
			t.Setenv("PLAYGROUND_MEDIA_CACHE_DIR", t.TempDir())
			const initial = 100000
			user := model.User{Id: 81, Username: "special-image-owner", Role: common.RoleCommonUser, Group: "default", Status: common.UserStatusEnabled, Quota: initial}
			require.NoError(t, db.Create(&user).Error)
			for i, suffix := range []string{"", "-flare", "-sunburst"} {
				channel := model.Channel{Id: 37 + i, Name: "test" + suffix, Key: "dummy", Status: common.ChannelStatusEnabled, Type: constant.ChannelTypeOpenAI,
					BaseURL: common.GetPointer(dto.QunaImageBaseURL), Models: dto.QunaImage25Model, Group: "default,standard,pro,code,internal", Priority: common.GetPointer(int64(30 - i*10)),
					Tag: common.GetPointer("quna-image-v1-25" + suffix), ModelMapping: common.GetPointer(`{"gpt-image-2.5-special":"gpt-image-2.5` + suffix + `-超分"}`)}
				require.NoError(t, db.Create(&channel).Error)
				require.NoError(t, channel.AddAbilities(nil))
			}
			common.MemoryCacheEnabled = true
			model.InitChannelCache()
			body := `{"model":"gpt-image-2.5-special","prompt":"test image","size":"1024x1024","n":1,"response_format":"b64_json","group":"default"}`
			requestFile := filepath.Join(t.TempDir(), "request.json")
			require.NoError(t, os.WriteFile(requestFile, []byte(body), 0600))
			payload := playgroundImageTaskPayload{Model: dto.QunaImage25Model, RequestID: "special-image-request", RequestFile: requestFile, RequestPath: "/pg/images/generations", ContentType: "application/json"}
			task := model.Task{TaskID: "test-special-image", UserId: user.Id, Platform: constant.TaskPlatformPlaygroundImage, Status: model.TaskStatusSubmitted, SubmitTime: time.Now().Unix(), Group: user.Group, Properties: model.Properties{OriginModelName: payload.Model}}
			task.SetData(payload)
			require.NoError(t, db.Create(&task).Error)
			client := service.GetHttpClient()
			if client == nil {
				client = http.DefaultClient
			}
			previous := client.Transport
			t.Cleanup(func() { client.Transport = previous })
			calls := 0
			client.Transport = seedreamReservationTestTransport(func(req *http.Request) (*http.Response, error) {
				calls++
				var stored model.Task
				require.NoError(t, db.First(&stored, task.ID).Error)
				require.Equal(t, 36+calls, stored.ChannelId)
				require.Equal(t, 8219, stored.Quota)
				var owner model.User
				require.NoError(t, db.First(&owner, user.Id).Error)
				require.Equal(t, initial-8219, owner.Quota)
				if calls == 1 {
					return &http.Response{StatusCode: 429, Body: io.NopCloser(strings.NewReader(`{}`))}, nil
				}
				size := 64
				if calls == 3 && succeed {
					size = 1024
				}
				var buf bytes.Buffer
				require.NoError(t, png.Encode(&buf, image.NewGray(image.Rect(0, 0, size, size))))
				reply := `{"data":[{"b64_json":"` + base64.StdEncoding.EncodeToString(buf.Bytes()) + `"}]}`
				return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(reply))}, nil
			})
			runPlaygroundImageTask(task.TaskID, user.Id, user.Username, user.Role, user.Group, user.Group, "")
			var after model.Task
			require.NoError(t, db.First(&after, task.ID).Error)
			require.Equal(t, 3, calls, after.FailReason)
			require.NoError(t, db.First(&user, user.Id).Error)
			if succeed {
				require.Equal(t, model.TaskStatus(model.TaskStatusSuccess), after.Status, after.FailReason)
				require.NotEmpty(t, after.PrivateData.ResultURL)
				require.Equal(t, 8219, after.Quota)
				require.Equal(t, initial-8219, user.Quota)
				require.Equal(t, 1, user.RequestCount)
			} else {
				require.Equal(t, model.TaskStatus(model.TaskStatusFailure), after.Status)
				require.Zero(t, after.Quota)
				require.Equal(t, initial, user.Quota)
				require.Zero(t, user.RequestCount)
			}
		})
	}
}
