package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
	"github.com/purple-computer/purpleume-go-sdk/rtc"
)

// A secret of the right shape; it belongs to no project.
const testSecret = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"

const testPasscode = "producer passcode 123"

func testConfig() config {
	return config{secret: testSecret, passcode: testPasscode, room: "panel", identity: "broadcast", resolution: "720p",
		stream: streamConfig{rtmpURL: "rtmp://a.rtmp.youtube.com/live2/abcd-efgh-ijkl-mnop", source: rtc.SourceCamera, ffmpeg: os.Args[0]}}
}

func call(t *testing.T, h http.Handler, method, path, passcode, body string) (*http.Response, map[string]any) {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if passcode != "" {
		req.Header.Set("Authorization", "Bearer "+passcode)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	res := rec.Result()
	var out map[string]any
	b, _ := io.ReadAll(res.Body)
	_ = json.Unmarshal(b, &out)
	return res, out
}

// The worker's token lets it receive and nothing else.
func TestTokenOnlyReceives(t *testing.T) {
	token, err := mintToken(purpleume.NewTokenMinter(testSecret), testConfig())
	if err != nil {
		t.Fatal(err)
	}
	parts := strings.Split(token, ".")
	payload, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		t.Fatal(err)
	}
	var claims purpleume.Claims
	if err := json.Unmarshal(payload, &claims); err != nil {
		t.Fatal(err)
	}
	g := claims.Grants
	if claims.Room != "panel" || claims.Identity != "broadcast" || claims.MaxResolution != "720p" || g == nil {
		t.Fatalf("claims = %+v", claims)
	}
	if g.Publish == nil || *g.Publish || g.Subscribe == nil || !*g.Subscribe || g.Message == nil || *g.Message ||
		g.Sources == nil || len(g.Sources) != 0 {
		t.Fatalf("grants = %+v", g)
	}
}

func TestConfigCheck(t *testing.T) {
	if err := testConfig().check(); err != nil {
		t.Fatal(err)
	}
	for name, change := range map[string]func(*config){
		"PURPLEUME_API_SECRET": func(c *config) { c.secret = "" },
		"pum_sk_":              func(c *config) { c.secret = "sk_live_123" },
		"HOST_PASSCODE":        func(c *config) { c.passcode = "short" },
		"ROOM":                 func(c *config) { c.room = "" },
		"RTMP_URL":             func(c *config) { c.stream.rtmpURL = "https://example.com/live" },
		"-source":              func(c *config) { c.stream.source = rtc.SourceMicrophone },
		"ffmpeg":               func(c *config) { c.stream.ffmpeg = filepath.Join(t.TempDir(), "no-ffmpeg") },
	} {
		c := testConfig()
		change(&c)
		if err := c.check(); err == nil || !strings.Contains(err.Error(), name) {
			t.Errorf("%s: %v", name, err)
		}
	}
}

// The producer API needs the passcode; Go live and Stop set what the worker
// wants, and the status never contains the RTMP address.
func TestProducerAPI(t *testing.T) {
	s := newService(testConfig())
	h := s.routes()
	if res, _ := call(t, h, http.MethodGet, "/healthz", "", ""); res.StatusCode != http.StatusOK {
		t.Fatalf("healthz: %d", res.StatusCode)
	}
	if res, _ := call(t, h, http.MethodGet, "/", "", ""); res.StatusCode != http.StatusOK {
		t.Fatalf("page: %d", res.StatusCode)
	}
	if res, _ := call(t, h, http.MethodGet, "/api/broadcast", "", ""); res.StatusCode != http.StatusUnauthorized {
		t.Fatalf("no passcode: %d", res.StatusCode)
	}
	if res, _ := call(t, h, http.MethodPost, "/api/broadcast", "wrong passcode 000", `{"live":true}`); res.StatusCode != http.StatusUnauthorized {
		t.Fatalf("wrong passcode: %d", res.StatusCode)
	}
	if res, _ := call(t, h, http.MethodPost, "/api/broadcast", testPasscode, `{}`); res.StatusCode != http.StatusBadRequest {
		t.Fatalf("no live: %d", res.StatusCode)
	}
	res, st := call(t, h, http.MethodPost, "/api/broadcast", testPasscode, `{"live":true}`)
	if res.StatusCode != http.StatusOK || st["live"] != true || st["room"] != "panel" {
		t.Fatalf("go live: %d %v", res.StatusCode, st)
	}
	if !s.wantsLive() {
		t.Fatal("not live")
	}
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/broadcast", nil)
	req.Header.Set("Authorization", "Bearer "+testPasscode)
	h.ServeHTTP(rec, req)
	if strings.Contains(rec.Body.String(), "rtmp") || strings.Contains(rec.Body.String(), "abcd") {
		t.Fatalf("the status shows the stream key: %s", rec.Body)
	}
	if _, st := call(t, h, http.MethodPost, "/api/broadcast", testPasscode, `{"live":false}`); st["live"] != false || s.wantsLive() {
		t.Fatalf("stop: %v", st)
	}
	s.set(stateNotConfigured, errors.New("set RTMP_URL"))
	if res, st := call(t, h, http.MethodGet, "/api/broadcast", testPasscode, ""); res.StatusCode != http.StatusServiceUnavailable || !strings.Contains(st["error"].(string), "RTMP_URL") {
		t.Fatalf("not configured: %d %v", res.StatusCode, st)
	}
}

func TestWants(t *testing.T) {
	anyone := newStream(streamConfig{source: rtc.SourceCamera}, nil)
	alice := newStream(streamConfig{source: rtc.SourceScreen, watch: "alice"}, nil)
	for _, c := range []struct {
		h        *stream
		identity string
		kind     rtc.Kind
		source   rtc.Source
		want     bool
	}{
		{anyone, "bob", rtc.KindVideo, rtc.SourceCamera, true},
		{anyone, "bob", rtc.KindVideo, rtc.SourceScreen, false},
		{anyone, "bob", rtc.KindAudio, rtc.SourceMicrophone, true},
		{alice, "alice", rtc.KindVideo, rtc.SourceScreen, true},
		{alice, "alice", rtc.KindVideo, rtc.SourceCamera, false},
		{alice, "bob", rtc.KindAudio, rtc.SourceMicrophone, false},
	} {
		if got := c.h.wants(c.identity, c.kind, c.source); got != c.want {
			t.Errorf("watch %q source %s: %s %s %s = %t", c.h.cfg.watch, c.h.cfg.source, c.identity, c.kind, c.source, got)
		}
	}
}

func TestFFmpegArgs(t *testing.T) {
	cfg := streamConfig{rtmpURL: "rtmp://live.twitch.tv/app/live_123", encoder: "libx264", size: "1920x1080", bitrate: "6000k"}
	args := ffmpegArgs(cfg)
	joined := strings.Join(args, " ")
	for _, want := range []string{
		"-f matroska -i pipe:0", "scale=1920:1080:force_original_aspect_ratio=decrease", "-c:v libx264",
		"-b:v 6000k -maxrate 6000k -bufsize 12000k", "-g 60", "-c:a aac", "-ar 48000", "-f flv",
	} {
		if !strings.Contains(joined, want) {
			t.Errorf("missing %q in %s", want, joined)
		}
	}
	if args[len(args)-1] != cfg.rtmpURL {
		t.Fatalf("output: %s", args[len(args)-1])
	}
}

// ffmpeg's messages can contain the output address; the stream key must
// not reach the log.
func TestRedactor(t *testing.T) {
	var out bytes.Buffer
	r := &redactor{w: &out, secret: "rtmp://a.rtmp.youtube.com/live2/abcd-efgh-ijkl-mnop"}
	_, _ = r.Write([]byte("[flv] Failed to connect to rtmp://a.rtmp.youtube.com/live2/abcd-efgh-ijkl-mnop: refused\n"))
	_, _ = r.Write([]byte("[rtmp] stream abcd-efgh-ijkl-mnop not found\n"))
	if strings.Contains(out.String(), "abcd-efgh") {
		t.Fatalf("log = %q", out.String())
	}
}

func TestRetryAfter(t *testing.T) {
	for _, c := range []struct {
		err  error
		want time.Duration
	}{
		{&purpleume.APIError{Code: purpleume.CodeRateLimited, RetryAfter: 7 * time.Second}, 7 * time.Second},
		{&purpleume.APIError{Code: purpleume.CodeUnauthorized}, time.Minute},
		{&rtc.Error{Code: rtc.CodeLimitExceeded}, time.Minute},
		{errors.New("network"), 10 * time.Second},
	} {
		if got := retryAfter(c.err, 5*time.Second); got != c.want {
			t.Errorf("%v: %v, want %v", c.err, got, c.want)
		}
	}
}
