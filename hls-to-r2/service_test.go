package main

import (
	"context"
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
	ok := config{secret: testSecret, room: "stage", publicURL: "https://stream.example.com",
		r2:     r2Config{accountID: "abc", bucket: "streams", accessKey: "k", secretKey: "s"},
		stream: streamConfig{source: rtc.SourceCamera, ffmpeg: os.Args[0]}}
	if err := ok.check(); err != nil {
		t.Fatal(err)
	}
	for name, change := range map[string]func(*config){
		"PURPLEUME_API_SECRET": func(c *config) { c.secret = "" },
		"pum_sk_":              func(c *config) { c.secret = "sk_live_123" },
		"ROOM":                 func(c *config) { c.room = "" },
		"-source":              func(c *config) { c.stream.source = rtc.SourceMicrophone },
		"ffmpeg":               func(c *config) { c.stream.ffmpeg = filepath.Join(t.TempDir(), "no-ffmpeg") },
		"R2_ACCOUNT_ID":        func(c *config) { c.r2.accountID = "" },
		"R2_SECRET_ACCESS_KEY": func(c *config) { c.r2.secretKey = "" },
		"R2_PUBLIC_URL":        func(c *config) { c.publicURL = "stream.example.com" },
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
		"-hls_time 2", "-hls_playlist_type event", "-hls_start_number_source epoch", "-output_ts_offset 1.500",
		"temp_file", "omit_endlist",
	} {
		if !strings.Contains(joined, want) {
			t.Errorf("missing %q in %s", want, joined)
		}
	}
	if strings.Contains(joined, "delete_segments") {
		t.Error("segments must stay in the playlist: it becomes the recording")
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

// Segments go up before the playlist that lists them, with their cache
// times; an unchanged playlist is not uploaded again, and a flagged video
// takes every object of the session with it.
func TestUpload(t *testing.T) {
	f, srv := newFakeS3()
	defer srv.Close()
	dir := t.TempDir()
	h := newStream(streamConfig{dir: dir, bucket: testBucket(srv.URL), prefix: "live/stage/20261209-100000"})
	write := func(name, body string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("s1-00001.ts", "one")
	write("s1-00002.ts.tmp", "still being written")
	write(playlistName, "#EXTM3U\n#EXTINF:2.0,\ns1-00001.ts\n")
	ctx := context.Background()
	for range 2 {
		if err := h.upload(ctx); err != nil {
			t.Fatal(err)
		}
	}
	want := []string{"PUT /streams/live/stage/20261209-100000/s1-00001.ts", "PUT /streams/live/stage/20261209-100000/index.m3u8"}
	if !slices.Equal(f.log, want) {
		t.Fatalf("requests = %v", f.log)
	}
	seg := f.objects["/streams/live/stage/20261209-100000/s1-00001.ts"]
	list := f.objects["/streams/live/stage/20261209-100000/index.m3u8"]
	if seg.contentType != "video/mp2t" || seg.cache != segmentCache || list.contentType != "application/vnd.apple.mpegurl" || list.cache != playlistCache {
		t.Fatalf("headers: %+v %+v", seg, list)
	}
	if _, err := os.Stat(filepath.Join(dir, "s1-00001.ts")); !os.IsNotExist(err) {
		t.Fatal("an uploaded segment stays on disk")
	}
	if _, err := os.Stat(filepath.Join(dir, "s1-00002.ts.tmp")); err != nil {
		t.Fatal("an incomplete segment was touched")
	}
	// A failed upload is tried again at the next pass.
	write("s1-00002.ts", "two")
	f.fail = true
	if err := h.upload(ctx); err == nil {
		t.Fatal("no error from a failing bucket")
	}
	f.fail = false
	write(playlistName, "#EXTM3U\n#EXTINF:2.0,\ns1-00001.ts\n#EXTINF:2.0,\ns1-00002.ts\n")
	if err := h.upload(ctx); err != nil {
		t.Fatal(err)
	}
	if len(f.objects) != 3 || !strings.Contains(string(f.objects["/streams/live/stage/20261209-100000/index.m3u8"].body), "s1-00002.ts") {
		t.Fatalf("objects = %v", f.objects)
	}
	if err := h.deleteUploaded(ctx); err != nil {
		t.Fatal(err)
	}
	if len(f.objects) != 0 {
		t.Fatalf("left in the bucket: %v", f.objects)
	}
}

func TestSessionPrefix(t *testing.T) {
	at := time.Date(2026, 12, 9, 10, 0, 5, 0, time.FixedZone("JST", 9*3600))
	if got := sessionPrefix("live", "stage/../x y", at); got != "live/stage_.._x_y/20261209-010005" {
		t.Fatalf("prefix = %q", got)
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

// A playlist that lists a segment not in R2 yet waits for the next pass.
func TestPlaylistWaitsForItsSegments(t *testing.T) {
	f, srv := newFakeS3()
	defer srv.Close()
	dir := t.TempDir()
	h := newStream(streamConfig{dir: dir, bucket: testBucket(srv.URL), prefix: "live/x/1"})
	if err := os.WriteFile(filepath.Join(dir, playlistName), []byte("#EXTM3U\n#EXTINF:2.0,\ns1-00007.ts\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := h.upload(context.Background()); err != nil {
		t.Fatal(err)
	}
	if len(f.log) != 0 {
		t.Fatalf("requests = %v", f.log)
	}
}
