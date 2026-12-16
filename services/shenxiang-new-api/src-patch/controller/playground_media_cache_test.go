package controller

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestNormalizePlaygroundMediaKindSupportsReferenceAudioAndVideo(t *testing.T) {
	tests := []struct {
		name string
		kind string
		ext  string
		want string
	}{
		{name: "explicit audio", kind: "audio", ext: ".mp3", want: "audio"},
		{name: "mp3 extension", ext: ".mp3", want: "audio"},
		{name: "m4a extension", ext: ".m4a", want: "audio"},
		{name: "mov extension", ext: ".mov", want: "video"},
		{name: "m4v extension", ext: ".m4v", want: "video"},
		{name: "image default", ext: ".png", want: "image"},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			got := normalizePlaygroundMediaKind(test.kind, test.ext)
			if got != test.want {
				t.Fatalf("normalizePlaygroundMediaKind(%q, %q) = %q, want %q", test.kind, test.ext, got, test.want)
			}
		})
	}
}

func TestExtFromRemotePathSupportsReferenceAudioAndVideo(t *testing.T) {
	tests := map[string]string{
		"/asset/ref.mp3": ".mp3",
		"/asset/ref.m4a": ".m4a",
		"/asset/ref.aac": ".aac",
		"/asset/ref.wav": ".wav",
		"/asset/ref.mov": ".mov",
		"/asset/ref.m4v": ".m4v",
	}

	for path, want := range tests {
		if got := extFromRemotePath(path); got != want {
			t.Fatalf("extFromRemotePath(%q) = %q, want %q", path, got, want)
		}
	}
}

func TestIsValidPlaygroundMediaFilenameSupportsReferenceAudioAndVideo(t *testing.T) {
	stem := "0123456789abcdef0123456789abcdef"
	for _, ext := range []string{".mov", ".m4v", ".mp3", ".m4a", ".aac", ".wav"} {
		if !isValidPlaygroundMediaFilename(stem + ext) {
			t.Fatalf("isValidPlaygroundMediaFilename(%q) = false, want true", stem+ext)
		}
	}
}

func TestPlaygroundMediaDownloadRetriesOnlyTheArtifactGET(t *testing.T) {
	for _, status := range []int{http.StatusBadGateway, http.StatusNotFound, http.StatusOK} {
		t.Run(http.StatusText(status), func(t *testing.T) {
			var calls atomic.Int32
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method != http.MethodGet {
					t.Errorf("download used %s", r.Method)
				}
				attempt := calls.Add(1)
				if attempt == 1 && status != http.StatusOK {
					w.WriteHeader(status)
					return
				}
				if attempt == 1 {
					// Simulate a connection closing before the complete response arrives.
					w.Header().Set("Content-Length", "100")
					_, _ = w.Write([]byte("partial"))
					return
				}
				_, _ = w.Write([]byte("complete"))
			}))
			defer server.Close()
			u, err := url.Parse(server.URL)
			require.NoError(t, err)
			got, err := downloadPlaygroundMediaResult(context.Background(), server.Client(), u, func(response *http.Response) (*playgroundMediaItem, error) {
				data, err := io.ReadAll(response.Body)
				return &playgroundMediaItem{ID: string(data)}, err
			})
			if status == http.StatusNotFound {
				require.ErrorContains(t, err, "404")
				require.EqualValues(t, 1, calls.Load())
			} else {
				require.NoError(t, err)
				require.EqualValues(t, 2, calls.Load())
				require.Equal(t, "complete", got.ID)
			}
		})
	}
}

func TestPlaygroundMediaListingAndCleanupRespectRecordedExpiry(t *testing.T) {
	root := t.TempDir()
	t.Setenv("PLAYGROUND_MEDIA_CACHE_DIR", root)
	t.Setenv("PLAYGROUND_MEDIA_KEEP_MINUTES", "1440")
	require.Equal(t, 72*time.Hour, playgroundMediaRetentionDuration())
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Set("id", 123)
	dir := filepath.Join(root, "u-123")
	require.NoError(t, os.MkdirAll(dir, 0700))
	now := time.Now()
	live := filepath.Join(dir, "0123456789abcdef0123456789abcdef.png")
	expired := filepath.Join(dir, "abcdef0123456789abcdef0123456789.png")
	legacy := filepath.Join(dir, "00000000000000000000000000000001.png")
	require.NoError(t, os.WriteFile(legacy, []byte("fixture"), 0600))
	legacyTime := now.Add(-60 * time.Hour)
	require.NoError(t, os.Chtimes(legacy, legacyTime, legacyTime))
	for path, expiry := range map[string]time.Time{live: now.Add(time.Hour), expired: now.Add(-time.Hour)} {
		require.NoError(t, os.WriteFile(path, []byte("fixture"), 0600))
		require.NoError(t, writePlaygroundMediaMetadata(path, &playgroundMediaItem{ExpiresAt: expiry.Format(time.RFC3339)}))
		old := now.Add(-80 * time.Hour)
		require.NoError(t, os.Chtimes(path, old, old))
		require.NoError(t, os.Chtimes(path+".json", old, old))
	}
	_, err := CleanupPlaygroundMediaCache(24 * time.Hour)
	require.NoError(t, err)
	require.FileExists(t, live)
	require.FileExists(t, live+".json")
	require.FileExists(t, legacy)
	require.NoFileExists(t, expired)
	items, err := listPlaygroundMedia(c)
	require.NoError(t, err)
	require.Len(t, items, 1)
	require.Equal(t, filepath.Base(live), items[0].Filename)
}
