package main

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
	"github.com/purple-computer/purpleume-go-sdk/rtc"
)

// A secret of the right shape; it belongs to no project.
const testSecret = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"

func testService(t *testing.T) *service {
	t.Helper()
	return newService(config{room: "stage", identity: "hls", stream: streamConfig{dir: t.TempDir(), source: rtc.SourceCamera}})
}

func get(t *testing.T, h http.Handler, path string) *http.Response {
	t.Helper()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
	return rec.Result()
}

// The converter's token lets it receive and nothing else.
func TestTokenOnlyReceives(t *testing.T) {
	token, err := mintToken(purpleume.NewTokenMinter(testSecret), config{room: "stage", identity: "hls", resolution: "720p"})
	if err != nil {
		t.Fatal(err)
	}
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		t.Fatalf("not a JWT: %d parts", len(parts))
	}
	payload, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		t.Fatal(err)
	}
	var claims purpleume.Claims
	if err := json.Unmarshal(payload, &claims); err != nil {
		t.Fatal(err)
	}
	g := claims.Grants
	if claims.Room != "stage" || claims.Identity != "hls" || claims.MaxResolution != "720p" || g == nil {
		t.Fatalf("claims = %+v", claims)
	}
	if g.Publish == nil || *g.Publish || g.Subscribe == nil || !*g.Subscribe || g.Message == nil || *g.Message ||
		g.Sources == nil || len(g.Sources) != 0 {
		t.Fatalf("grants = %+v", g)
	}
	if ttl := claims.ExpiresAt - claims.IssuedAt; ttl != 600 {
		t.Fatalf("ttl = %d s", ttl)
	}
}

// Without a usable configuration the service does not join, but it stays up
// and says what is missing.
func TestConfigCheck(t *testing.T) {
	ok := config{secret: testSecret, room: "stage", stream: streamConfig{source: rtc.SourceCamera, ffmpeg: os.Args[0]}}
	if err := ok.check(); err != nil {
		t.Fatal(err)
	}
	for name, change := range map[string]func(*config){
		"PURPLEUME_API_SECRET": func(c *config) { c.secret = "" },
		"pum_sk_":              func(c *config) { c.secret = "sk_live_123" },
		"ROOM":                 func(c *config) { c.room = "" },
		"-source":              func(c *config) { c.stream.source = rtc.SourceMicrophone },
		"ffmpeg":               func(c *config) { c.stream.ffmpeg = filepath.Join(t.TempDir(), "no-ffmpeg") },
	} {
		c := ok
		change(&c)
		if err := c.check(); err == nil || !strings.Contains(err.Error(), name) {
			t.Errorf("%s: %v", name, err)
		}
	}
}

func TestHealthzAndStatus(t *testing.T) {
	s := testService(t)
	s.set(stateNotConfigured, errors.New("set PURPLEUME_API_SECRET"))
	h := s.routes()
	if res := get(t, h, "/healthz"); res.StatusCode != http.StatusOK {
		t.Fatalf("healthz: %d", res.StatusCode)
	}
	res := get(t, h, "/status")
	var st status
	if err := json.NewDecoder(res.Body).Decode(&st); err != nil {
		t.Fatal(err)
	}
	if st.Room != "stage" || st.State != stateNotConfigured || st.OnAir || !strings.Contains(st.Error, "PURPLEUME_API_SECRET") {
		t.Fatalf("status = %+v", st)
	}
	page := get(t, h, "/")
	body, _ := io.ReadAll(page.Body)
	if page.StatusCode != http.StatusOK || !strings.Contains(string(body), `integrity="sha384-`) {
		t.Fatalf("page: %d", page.StatusCode)
	}
	if res := get(t, h, "/other"); res.StatusCode != http.StatusNotFound {
		t.Fatalf("/other: %d", res.StatusCode)
	}
}

// Only the playlist and the segments are served, with cache times a CDN can follow.
func TestServeHLS(t *testing.T) {
	s := testService(t)
	dir := s.cfg.stream.dir
	for name, body := range map[string]string{playlistName: "#EXTM3U\n", "s1-00001.ts": "ts", "notes.txt": "x", "s1-00002.ts.tmp": "x"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	h := s.routes()
	for path, want := range map[string]struct {
		status int
		typ    string
		cache  string
	}{
		"/hls/index.m3u8":      {200, "application/vnd.apple.mpegurl", "public, max-age=1"},
		"/hls/s1-00001.ts":     {200, "video/mp2t", "public, max-age=60"},
		"/hls/s1-00009.ts":     {404, "", ""},
		"/hls/notes.txt":       {404, "", ""},
		"/hls/s1-00002.ts.tmp": {404, "", ""},
		"/hls/..%2fmain.go":    {404, "", ""},
	} {
		res := get(t, h, path)
		if res.StatusCode != want.status {
			t.Errorf("%s: status %d", path, res.StatusCode)
			continue
		}
		if want.status == 200 && (res.Header.Get("Content-Type") != want.typ || res.Header.Get("Cache-Control") != want.cache ||
			res.Header.Get("Access-Control-Allow-Origin") != "*") {
			t.Errorf("%s: %v", path, res.Header)
		}
	}
}

func TestWants(t *testing.T) {
	anyone := newStream(streamConfig{source: rtc.SourceCamera})
	alice := newStream(streamConfig{source: rtc.SourceScreen, watch: "alice"})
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
		{alice, "alice", rtc.KindAudio, rtc.SourceMicrophone, true},
		{alice, "bob", rtc.KindVideo, rtc.SourceScreen, false},
		{alice, "bob", rtc.KindAudio, rtc.SourceMicrophone, false},
	} {
		if got := c.h.wants(c.identity, c.kind, c.source); got != c.want {
			t.Errorf("watch %q source %s: %s %s %s = %t", c.h.cfg.watch, c.h.cfg.source, c.identity, c.kind, c.source, got)
		}
	}
}

func TestFFmpegArgs(t *testing.T) {
	args := ffmpegArgs(streamConfig{dir: "out", encoder: "libx264", size: "1280x720"}, 1500*time.Millisecond, "epoch", "sabc")
	joined := strings.Join(args, " ")
	for _, want := range []string{
		"-f matroska -i pipe:0", "scale=1280:720:force_original_aspect_ratio=decrease", "-c:v libx264", "-c:a aac",
		"-hls_time 2", "-hls_start_number_source epoch", "-output_ts_offset 1.500",
		"delete_segments", "temp_file", "omit_endlist",
	} {
		if !strings.Contains(joined, want) {
			t.Errorf("missing %q in %s", want, joined)
		}
	}
	if args[len(args)-1] != filepath.Join("out", playlistName) || !slices.Contains(args, filepath.Join("out", "sabc-%05d.ts")) {
		t.Fatalf("outputs: %v", args[len(args)-3:])
	}
}

// At the end of the room the playlist is marked as complete, once.
func TestEndPlaylist(t *testing.T) {
	path := filepath.Join(t.TempDir(), playlistName)
	if err := endPlaylist(path); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("no playlist: %v", err)
	}
	if err := os.WriteFile(path, []byte("#EXTM3U\n#EXTINF:2.0,\ns1-00001.ts"), 0o644); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := endPlaylist(path); err != nil {
			t.Fatal(err)
		}
	}
	b, _ := os.ReadFile(path)
	if string(b) != "#EXTM3U\n#EXTINF:2.0,\ns1-00001.ts\n#EXT-X-ENDLIST\n" {
		t.Fatalf("playlist = %q", b)
	}
}

// Old segments that the playlist does not list are deleted; listed and new
// ones stay.
func TestSweep(t *testing.T) {
	dir := t.TempDir()
	now := time.Now()
	old := now.Add(-time.Minute)
	files := map[string]time.Time{
		"s1-00001.ts": old, // listed
		"s1-00000.ts": old, // left the list
		"s2-00000.ts": now, // just written
		"x.ts.tmp":    old, // an interrupted write
		"notes.txt":   old,
	}
	for name, at := range files {
		p := filepath.Join(dir, name)
		if err := os.WriteFile(p, nil, 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(p, at, at); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(dir, playlistName), []byte("#EXTM3U\n#EXTINF:2.0,\ns1-00001.ts\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := sweep(dir, now); err != nil {
		t.Fatal(err)
	}
	for name, want := range map[string]bool{"s1-00001.ts": true, "s1-00000.ts": false, "s2-00000.ts": true, "x.ts.tmp": false, "notes.txt": true} {
		_, err := os.Stat(filepath.Join(dir, name))
		if (err == nil) != want {
			t.Errorf("%s: kept %t, want %t", name, err == nil, want)
		}
	}
	if err := clean(dir); err != nil {
		t.Fatal(err)
	}
	left, _ := filepath.Glob(filepath.Join(dir, "*"))
	if len(left) != 1 || filepath.Base(left[0]) != "notes.txt" {
		t.Fatalf("after clean: %v", left)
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
		{&rtc.Error{Code: rtc.CodeRegionAtCapacity, RetryAfter: 3 * time.Second}, 3 * time.Second},
		{errors.New("network"), 10 * time.Second},
	} {
		if got := retryAfter(c.err, 5*time.Second); got != c.want {
			t.Errorf("%v: %v, want %v", c.err, got, c.want)
		}
	}
}
