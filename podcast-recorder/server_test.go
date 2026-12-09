package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// A made-up secret of the right shape: tokens are signed locally, so no
// request goes to purpleUMe.
const testSecret = "pum_sk_01JZ0000000000000000000000_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
const testPasscode = "correct horse battery"

func newTestService(t *testing.T) (*service, http.Handler) {
	t.Helper()
	s := newService(context.Background(), testSecret, testPasscode, t.TempDir(), time.Minute)
	return s, s.routes()
}

func call(t *testing.T, h http.Handler, method, path, auth string, body any) (int, map[string]any) {
	t.Helper()
	var r *http.Request
	if body != nil {
		b, _ := json.Marshal(body)
		r = httptest.NewRequest(method, path, bytes.NewReader(b))
	} else {
		r = httptest.NewRequest(method, path, nil)
	}
	if auth != "" {
		r.Header.Set("Authorization", "Bearer "+auth)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	out := map[string]any{}
	_ = json.Unmarshal(w.Body.Bytes(), &out)
	return w.Code, out
}

// claims decodes the payload of a JWT without checking it.
func claims(t *testing.T, token string) map[string]any {
	t.Helper()
	parts := strings.Split(token, ".")
	b, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		t.Fatal(err)
	}
	c := map[string]any{}
	_ = json.Unmarshal(b, &c)
	return c
}

func TestHostGetsTokenAndInvite(t *testing.T) {
	_, h := newTestService(t)
	code, out := call(t, h, "POST", "/api/token", "", map[string]string{"room": "show-1", "name": "Ana", "passcode": testPasscode})
	if code != 200 || out["host"] != true || out["invite"] == "" {
		t.Fatalf("%d %v", code, out)
	}
	c := claims(t, out["token"].(string))
	if c["room"] != "show-1" || c["maxResolution"] != "audio" {
		t.Fatalf("claims %v", c)
	}
	if !strings.HasPrefix(c["sub"].(string), "ana-") {
		t.Fatalf("identity %v", c["sub"])
	}
	grants := c["grants"].(map[string]any)
	if grants["sources"].([]any)[0] != "microphone" || len(grants["sources"].([]any)) != 1 {
		t.Fatalf("grants %v", grants)
	}

	// The guest's link opens this room, and only this one.
	invite := out["invite"].(string)
	code, g := call(t, h, "POST", "/api/token", "", map[string]string{"room": "show-1", "name": "Ben", "invite": invite})
	if code != 200 || g["host"] != false || g["invite"] != nil {
		t.Fatalf("guest: %d %v", code, g)
	}
	if code, _ := call(t, h, "POST", "/api/token", "", map[string]string{"room": "show-2", "name": "Ben", "invite": invite}); code != 403 {
		t.Fatalf("another room with the same invite: %d", code)
	}
}

func TestTokenRefusals(t *testing.T) {
	_, h := newTestService(t)
	for _, body := range []map[string]string{
		{"room": "show-1", "name": "Eve"},                                   // nothing
		{"room": "show-1", "name": "Eve", "passcode": "wrong passcode!!"},   // wrong passcode
		{"room": "show-1", "name": "Eve", "invite": "AAAAAAAAAAAAAAAAAAAA"}, // made-up invite
	} {
		if code, _ := call(t, h, "POST", "/api/token", "", body); code != 403 {
			t.Errorf("%v: %d, want 403", body, code)
		}
	}
	for _, body := range []map[string]string{
		{"room": "../etc", "name": "Eve", "passcode": testPasscode},
		{"room": "show-1", "name": "  ", "passcode": testPasscode},
	} {
		if code, _ := call(t, h, "POST", "/api/token", "", body); code != 400 {
			t.Errorf("%v: %d, want 400", body, code)
		}
	}
}

func TestNoPasscodeConfiguredNobodyHosts(t *testing.T) {
	s := newService(context.Background(), testSecret, "", t.TempDir(), time.Minute)
	if code, _ := call(t, s.routes(), "POST", "/api/token", "", map[string]string{"room": "show-1", "name": "Ana", "passcode": ""}); code != 403 {
		t.Fatalf("%d", code)
	}
}

func TestRecordingNeedsTheHost(t *testing.T) {
	s, h := newTestService(t)
	started := 0
	s.start = func(ctx context.Context, room string) (*recording, error) {
		started++
		rec := &recording{done: make(chan struct{}), m: manifest{Room: room, ID: "20261209-120000"}}
		rec.cancel = func() { close(rec.done) }
		return rec, nil
	}
	if code, _ := call(t, h, "POST", "/api/record", "", map[string]string{"room": "show-1", "action": "start"}); code != 401 {
		t.Fatalf("no passcode: %d", code)
	}
	if code, _ := call(t, h, "POST", "/api/record", "wrong", map[string]string{"room": "show-1", "action": "start"}); code != 401 {
		t.Fatalf("wrong passcode: %d", code)
	}
	if started != 0 {
		t.Fatal("the recorder started without the host")
	}
	if code, out := call(t, h, "POST", "/api/record", testPasscode, map[string]string{"room": "show-1", "action": "start"}); code != 200 || out["recording"] != true {
		t.Fatalf("start: %d %v", code, out)
	}
	if code, _ := call(t, h, "POST", "/api/record", testPasscode, map[string]string{"room": "show-1", "action": "start"}); code != 409 {
		t.Fatalf("second start: %d", code)
	}
	if code, out := call(t, h, "POST", "/api/record", testPasscode, map[string]string{"room": "show-1", "action": "stop"}); code != 200 || out["recording"] != false {
		t.Fatalf("stop: %d %v", code, out)
	}
	if code, _ := call(t, h, "POST", "/api/record", testPasscode, map[string]string{"room": "show-1", "action": "stop"}); code != 409 {
		t.Fatalf("second stop: %d", code)
	}
}

func TestRecordingsAreListedAndServedToTheHostOnly(t *testing.T) {
	s, h := newTestService(t)
	dir := filepath.Join(s.dir, "show-1", "20261209-120000")
	_ = os.MkdirAll(dir, 0o755)
	m := manifest{Room: "show-1", ID: "20261209-120000", Files: []fileInfo{{File: "0001200-ana-1f3c.ogg", Identity: "ana-1f3c", OffsetMs: 1200, DurationMs: 5000}}}
	b, _ := json.Marshal(m)
	_ = os.WriteFile(filepath.Join(dir, "manifest.json"), b, 0o644)
	_ = os.WriteFile(filepath.Join(dir, "0001200-ana-1f3c.ogg"), []byte("OggS"), 0o644)
	_ = os.WriteFile(filepath.Join(s.dir, "secret.txt"), []byte("no"), 0o644)

	if code, _ := call(t, h, "GET", "/api/recordings?room=show-1", "", nil); code != 401 {
		t.Fatalf("list without passcode: %d", code)
	}
	code, out := call(t, h, "GET", "/api/recordings?room=show-1", testPasscode, nil)
	if code != 200 || len(out["recordings"].([]any)) != 1 {
		t.Fatalf("list: %d %v", code, out)
	}
	r := httptest.NewRequest("GET", "/api/recordings/show-1/20261209-120000/0001200-ana-1f3c.ogg", nil)
	r.Header.Set("Authorization", "Bearer "+testPasscode)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != 200 || w.Body.String() != "OggS" || w.Header().Get("Content-Type") != "audio/ogg" {
		t.Fatalf("download: %d %q", w.Code, w.Body.String())
	}
	for _, path := range []string{
		"/api/recordings/show-1/20261209-120000/..%2F..%2Fsecret.txt",
		"/api/recordings/show-1/..%2F/secret.txt",
		"/api/recordings/show-1/20261209-120000/secret.txt",
	} {
		r := httptest.NewRequest("GET", path, nil)
		r.Header.Set("Authorization", "Bearer "+testPasscode)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code == 200 {
			t.Errorf("%s was served", path)
		}
	}
}

func TestHealthzAndPage(t *testing.T) {
	// Without any settings, as in a container started with .env.example.
	s := newService(context.Background(), "", "", t.TempDir(), time.Minute)
	for _, path := range []string{"/healthz", "/"} {
		w := httptest.NewRecorder()
		s.routes().ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != 200 {
			t.Errorf("%s: %d", path, w.Code)
		}
	}
}

func TestFileNames(t *testing.T) {
	if got := fileName(8341*time.Millisecond, "ana-1f3c"); got != "0008341-ana-1f3c.ogg" {
		t.Fatal(got)
	}
	if got := fileName(0, "../x y"); got != "0000000-x_y.ogg" {
		t.Fatal(got)
	}
	if !recordingFile.MatchString(fileName(time.Hour, "Ben-9a")) {
		t.Fatal("the recorder's own names must be downloadable")
	}
	if got := slug("Ana María O'Neil"); got != "ana-mar-a-o-neil" {
		t.Fatal(got)
	}
}
