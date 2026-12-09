package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
)

// A made-up secret in the format of an API key secret.
const testSecret = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"

func testRecorder(t *testing.T, b *bucket) *recorder {
	cfg := config{secret: testSecret, passcode: "open-sesame", identity: "recorder", dir: t.TempDir(), idle: time.Minute, max: 2}
	return newRecorder(context.Background(), cfg, nil, b)
}

func call(t *testing.T, h http.Handler, method, path, auth, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if auth != "" {
		req.Header.Set("Authorization", "Bearer "+auth)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, req)
	return w
}

func TestHealthz(t *testing.T) {
	w := call(t, testRecorder(t, nil).routes(), "GET", "/healthz", "", "")
	if w.Code != 200 {
		t.Fatalf("GET /healthz: %d", w.Code)
	}
}

func TestStartNeedsThePasscode(t *testing.T) {
	r := testRecorder(t, nil)
	r.join = func(context.Context, string, string) (*manifest, error) { t.Fatal("joined"); return nil, nil }
	h := r.routes()
	for _, auth := range []string{"", "wrong", "open-sesame-and-more"} {
		if w := call(t, h, "POST", "/recordings", auth, `{"room":"standup"}`); w.Code != http.StatusUnauthorized {
			t.Fatalf("passcode %q: %d", auth, w.Code)
		}
	}
	if w := call(t, h, "GET", "/recordings/standup", "", ""); w.Code != http.StatusUnauthorized {
		t.Fatalf("GET without passcode: %d", w.Code)
	}
	// Without RECORDER_PASSCODE set, nothing gets through, not even an empty one.
	r.cfg.passcode = ""
	if w := call(t, h, "POST", "/recordings", "", `{"room":"standup"}`); w.Code != http.StatusUnauthorized {
		t.Fatalf("no passcode configured: %d", w.Code)
	}
}

func TestStartChecksTheRoomName(t *testing.T) {
	h := testRecorder(t, nil).routes()
	for _, body := range []string{``, `{}`, `{"room":""}`, `{"room":"a/b"}`, `{"room":"` + strings.Repeat("x", 129) + `"}`} {
		if w := call(t, h, "POST", "/recordings", "open-sesame", body); w.Code != http.StatusBadRequest {
			t.Fatalf("%s: %d", body, w.Code)
		}
	}
}

// A whole recording, with a stand-in for joining the room: the files are
// uploaded, the manifest last, and deleted from disk afterwards.
func TestRecordingIsUploadedAndDeleted(t *testing.T) {
	fake, srv := newFakeS3(t)
	r := testRecorder(t, testBucket(t, srv.URL))
	release := make(chan struct{})
	var dir string
	r.join = func(_ context.Context, room, d string) (*manifest, error) {
		dir = d
		<-release // the room is running
		m := &manifest{Room: room, Session: "20261209T101500Z"}
		for _, name := range []string{"000120-alice-microphone-audio.mkv", "000450-alice-camera-video.mkv"} {
			if err := os.WriteFile(filepath.Join(d, name), []byte("media of "+name), 0o644); err != nil {
				return nil, err
			}
			m.Files = append(m.Files, trackFile{File: name, Identity: "alice"})
		}
		b, _ := json.Marshal(m)
		return m, os.WriteFile(filepath.Join(d, "manifest.json"), b, 0o644)
	}
	h := r.routes()
	w := call(t, h, "POST", "/recordings", "open-sesame", `{"room":"standup"}`)
	if w.Code != http.StatusAccepted || !strings.Contains(w.Body.String(), `"state":"recording"`) {
		t.Fatalf("start: %d %s", w.Code, w.Body)
	}
	if w := call(t, h, "POST", "/recordings", "open-sesame", `{"room":"standup"}`); w.Code != http.StatusConflict {
		t.Fatalf("second start of the same room: %d", w.Code)
	}
	close(release)
	r.wg.Wait()

	w = call(t, h, "GET", "/recordings/standup", "open-sesame", "")
	var st status
	if err := json.Unmarshal(w.Body.Bytes(), &st); err != nil || st.State != "uploaded" || len(st.Keys) != 3 {
		t.Fatalf("status: %s", w.Body)
	}
	if st.Keys[2] != "recordings/standup/20261209T101500Z/manifest.json" {
		t.Fatalf("keys: %v", st.Keys)
	}
	if string(fake.objects["recs/recordings/standup/20261209T101500Z/000450-alice-camera-video.mkv"]) != "media of 000450-alice-camera-video.mkv" {
		t.Fatal("the camera file is not in the bucket")
	}
	if _, err := os.Stat(dir); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("the local files were not deleted: %v", err)
	}
	// The room can be recorded again: its next session.
	r.join = func(context.Context, string, string) (*manifest, error) { return nil, errors.New("not_found") }
	if w := call(t, h, "POST", "/recordings", "open-sesame", `{"room":"standup"}`); w.Code != http.StatusAccepted {
		t.Fatalf("start again: %d", w.Code)
	}
	r.wg.Wait()
	if w := call(t, h, "GET", "/recordings/standup", "open-sesame", ""); !strings.Contains(w.Body.String(), `"state":"failed"`) {
		t.Fatalf("status after a failed join: %s", w.Body)
	}
}

func TestFailedUploadKeepsTheFiles(t *testing.T) {
	fake, srv := newFakeS3(t)
	fake.fail = ".mkv"
	r := testRecorder(t, testBucket(t, srv.URL))
	var dir string
	r.join = func(_ context.Context, room, d string) (*manifest, error) {
		dir = d
		_ = os.WriteFile(filepath.Join(d, "000001-bob-microphone-audio.mkv"), []byte("x"), 0o644)
		return &manifest{Room: room, Session: "s", Files: []trackFile{{File: "000001-bob-microphone-audio.mkv"}}}, nil
	}
	call(t, r.routes(), "POST", "/recordings", "open-sesame", `{"room":"standup"}`)
	r.wg.Wait()
	if _, err := os.Stat(filepath.Join(dir, "000001-bob-microphone-audio.mkv")); err != nil {
		t.Fatalf("the file is gone after a failed upload: %v", err)
	}
	if st := r.rooms["standup"]; st.State != "failed" || st.Error == "" {
		t.Fatalf("status %+v", st)
	}
}

func TestTooManyRecordings(t *testing.T) {
	r := testRecorder(t, nil)
	release := make(chan struct{})
	r.join = func(context.Context, string, string) (*manifest, error) { <-release; return nil, errors.New("stop") }
	h := r.routes()
	for _, room := range []string{"a", "b"} {
		if w := call(t, h, "POST", "/recordings", "open-sesame", `{"room":"`+room+`"}`); w.Code != http.StatusAccepted {
			t.Fatalf("%s: %d", room, w.Code)
		}
	}
	if w := call(t, h, "POST", "/recordings", "open-sesame", `{"room":"c"}`); w.Code != http.StatusServiceUnavailable {
		t.Fatalf("third: %d", w.Code)
	}
	close(release)
	r.wg.Wait()
}

// The recorder's token: its room and identity, and grants that let it
// receive but neither publish nor send messages.
func TestRecorderToken(t *testing.T) {
	token, err := mintToken(purpleume.NewTokenMinter(testSecret), "standup", "recorder")
	if err != nil {
		t.Fatal(err)
	}
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		t.Fatalf("not a JWT: %q", token)
	}
	raw, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		t.Fatal(err)
	}
	var claims struct {
		Room   string `json:"room"`
		Sub    string `json:"sub"`
		Name   string `json:"name"`
		Exp    int64  `json:"exp"`
		Grants struct {
			Publish   *bool    `json:"publish"`
			Subscribe *bool    `json:"subscribe"`
			Sources   []string `json:"sources"`
			Message   *bool    `json:"message"`
		} `json:"grants"`
	}
	if err := json.Unmarshal(raw, &claims); err != nil {
		t.Fatal(err)
	}
	g := claims.Grants
	if claims.Room != "standup" || claims.Sub != "recorder" || claims.Name != "Recorder" {
		t.Fatalf("claims %s", raw)
	}
	if g.Publish == nil || *g.Publish || g.Subscribe == nil || !*g.Subscribe || g.Message == nil || *g.Message || g.Sources == nil || len(g.Sources) != 0 {
		t.Fatalf("grants %s", raw)
	}
	if ttl := time.Until(time.Unix(claims.Exp, 0)); ttl > 10*time.Minute || ttl < 9*time.Minute {
		t.Fatalf("ttl %s", ttl)
	}
}

func TestObjectKey(t *testing.T) {
	if got := objectKey("recordings/", "team:standup", "20261209T101500Z", "manifest.json"); got != "recordings/team:standup/20261209T101500Z/manifest.json" {
		t.Fatal(got)
	}
}
