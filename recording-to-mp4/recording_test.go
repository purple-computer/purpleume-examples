package main

import (
	"encoding/base64"
	"encoding/json"
	"errors"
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

const testPasscode = "host passcode 12345"

// TestMain lets the test binary stand in for ffmpeg: with FAKE_FFMPEG set it
// writes its arguments into the output file (the last argument) and exits.
func TestMain(m *testing.M) {
	if os.Getenv("FAKE_FFMPEG") == "1" {
		out := os.Args[len(os.Args)-1]
		if err := os.WriteFile(out, []byte(strings.Join(os.Args[1:], "\n")), 0o644); err != nil {
			os.Exit(1)
		}
		os.Exit(0)
	}
	os.Exit(m.Run())
}

func TestTokenOnlyReceives(t *testing.T) {
	rc := &recorder{minter: purpleume.NewTokenMinter(testSecret), identity: "recorder", resolution: "720p"}
	token, err := rc.mintToken("standup")
	if err != nil {
		t.Fatal(err)
	}
	payload, err := base64.RawURLEncoding.DecodeString(strings.Split(token, ".")[1])
	if err != nil {
		t.Fatal(err)
	}
	var claims purpleume.Claims
	if err := json.Unmarshal(payload, &claims); err != nil {
		t.Fatal(err)
	}
	g := claims.Grants
	if claims.Room != "standup" || claims.Identity != "recorder" || claims.MaxResolution != "720p" || g == nil ||
		g.Publish == nil || *g.Publish || g.Subscribe == nil || !*g.Subscribe || g.Message == nil || *g.Message || len(g.Sources) != 0 {
		t.Fatalf("claims = %+v, grants = %+v", claims, g)
	}
}

func TestConfigCheck(t *testing.T) {
	ok := config{secret: testSecret, passcode: testPasscode, resolution: "720p", ffmpeg: os.Args[0]}
	if err := ok.check(); err != nil {
		t.Fatal(err)
	}
	for name, change := range map[string]func(*config){
		"PURPLEUME_API_SECRET": func(c *config) { c.secret = "" },
		"pum_sk_":              func(c *config) { c.secret = "sk_live_1" },
		"HOST_PASSCODE":        func(c *config) { c.passcode = "short" },
		"MAX_RESOLUTION":       func(c *config) { c.resolution = "audio" },
		"ffmpeg":               func(c *config) { c.ffmpeg = filepath.Join(t.TempDir(), "none") },
	} {
		c := ok
		change(&c)
		if err := c.check(); err == nil || !strings.Contains(err.Error(), name) {
			t.Errorf("%s: %v", name, err)
		}
	}
}

func TestRecordingNameIsSafe(t *testing.T) {
	got := recordingName(1500*time.Millisecond, "a/b", "../../etc/x", `v\i`)
	if got != "001500-a_b-______etc_x-v_i.mkv" || filepath.Base(got) != got {
		t.Fatalf("name = %q", got)
	}
}

// Concealed video is never written, and writing starts again only with a
// keyframe once it is lifted.
func TestVideoGate(t *testing.T) {
	key, delta, lost := &rtc.Sample{Keyframe: true}, &rtc.Sample{}, &rtc.Sample{Lost: 2}
	g := videoGate{video: true, wantKey: true}
	for i, c := range []struct {
		s         *rtc.Sample
		concealed bool
		want      bool
	}{
		{delta, false, false}, {key, false, true}, {delta, false, true},
		{key, true, false}, {delta, false, false}, {key, false, true},
		{lost, false, false}, {delta, false, false}, {key, false, true},
	} {
		if got, _ := g.next(c.s, c.concealed); got != c.want {
			t.Fatalf("frame %d: write %t", i, got)
		}
	}
	audio := videoGate{}
	if w, _ := audio.next(delta, true); !w {
		t.Fatal("audio is always written")
	}
}

func testTracks() []*trackFile {
	return []*trackFile{
		{File: "000300-alice-microphone-audio.mkv", Identity: "alice", Kind: "audio", StartMS: 300},
		{File: "000400-alice-camera-video.mkv", Identity: "alice", Kind: "video", StartMS: 400},
		{File: "005000-bob-microphone-audio.mkv", Identity: "bob", Kind: "audio", StartMS: 5000},
		{File: "009000-alice-camera-video.mkv", Identity: "alice", Kind: "video", StartMS: 9000},
	}
}

func TestPeople(t *testing.T) {
	ps := people(testTracks())
	if len(ps) != 2 || ps[0].identity != "alice" || len(ps[0].video) != 2 || len(ps[0].audio) != 1 ||
		ps[1].identity != "bob" || len(ps[1].video) != 0 || len(ps[1].audio) != 1 {
		t.Fatalf("people = %+v", ps)
	}
}

// Each track file is placed at its start; the MP4 is as long as the recording.
func TestPersonArgs(t *testing.T) {
	alice := people(testTracks())[0]
	args := personArgs("rec", alice, 12500*time.Millisecond, "out.mp4.part")
	joined := strings.Join(args, " ")
	for _, want := range []string{
		"color=c=black:s=1280x720:r=30:d=12.500", "anullsrc=r=48000:cl=stereo:d=12.500",
		"-i " + filepath.Join("rec", "tracks", "000400-alice-camera-video.mkv"),
		"[2:v]setpts=PTS-STARTPTS+0.400/TB", "[3:v]setpts=PTS-STARTPTS+9.000/TB",
		"[0:v][v0]overlay=eof_action=pass:repeatlast=0[o0]", "[o0][v1]overlay",
		"[4:a]asetpts=PTS-STARTPTS,aresample=async=1000:first_pts=0,adelay=300:all=1[a2]",
		"[1:a][a2]amix=inputs=2:duration=first:normalize=0[aout]",
		"-c:v libx264", "-c:a aac", "-movflags +faststart",
	} {
		if !strings.Contains(joined, want) {
			t.Errorf("missing %q in\n%s", want, joined)
		}
	}
	if args[len(args)-1] != "out.mp4.part" {
		t.Fatal("output is not last")
	}
}

func TestGridArgs(t *testing.T) {
	joined := strings.Join(gridArgs([]string{"a.mp4", "b.mp4", "c.mp4"}, "grid.mp4.part"), " ")
	for _, want := range []string{"[0:v]scale=640:360", "xstack=inputs=3:layout=0_0|640_0|0_360:fill=black,pad=1280:720:0:0", "amix=inputs=3"} {
		if !strings.Contains(joined, want) {
			t.Errorf("missing %q in %s", want, joined)
		}
	}
}

// convert runs ffmpeg once per person and once for the grid, and renames
// each .part file when ffmpeg succeeds. convertAgain does it from a manifest.
func TestConvertAgain(t *testing.T) {
	t.Setenv("FAKE_FFMPEG", "1")
	dir := t.TempDir()
	start := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	end := start.Add(12 * time.Second)
	rec := &recording{ID: "standup-20261209-100000", Room: "standup", Started: start, Ended: &end, Tracks: testTracks(), MP4: []string{}, Convert: convConverting, dir: dir}
	if err := rec.save(); err != nil {
		t.Fatal(err)
	}
	if err := convertAgain(os.Args[0], dir); err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(filepath.Join(dir, "manifest.json"))
	var got recording
	_ = json.Unmarshal(b, &got)
	if got.Convert != convDone || !slices.Equal(got.MP4, []string{"alice.mp4", "bob.mp4", "grid.mp4"}) {
		t.Fatalf("manifest = %s", b)
	}
	for _, f := range got.MP4 {
		if _, err := os.Stat(filepath.Join(dir, f)); err != nil {
			t.Fatal(err)
		}
	}
	if parts, _ := filepath.Glob(filepath.Join(dir, "*.part")); len(parts) != 0 {
		t.Fatalf("left over: %v", parts)
	}
	args, _ := os.ReadFile(filepath.Join(dir, "alice.mp4"))
	if !strings.Contains(string(args), "d=12.000") {
		t.Fatalf("length: %s", args)
	}
	// A failing ffmpeg marks the conversion as failed.
	if err := convertAgain(filepath.Join(t.TempDir(), "no-ffmpeg"), dir); err == nil {
		t.Fatal("no error")
	}
	b, _ = os.ReadFile(filepath.Join(dir, "manifest.json"))
	if !strings.Contains(string(b), `"convert": "failed"`) {
		t.Fatalf("manifest = %s", b)
	}
}

func call(t *testing.T, h http.Handler, method, path, passcode, body string) *http.Response {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if passcode != "" {
		req.Header.Set("Authorization", "Bearer "+passcode)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec.Result()
}

// Every API route needs the passcode; only MP4 files and the manifest of a
// recording can be downloaded.
func TestRoutes(t *testing.T) {
	dir := t.TempDir()
	id := "standup-20261209-100000"
	_ = os.MkdirAll(filepath.Join(dir, id, "tracks"), 0o755)
	for _, f := range []string{"manifest.json", "alice.mp4", filepath.Join("tracks", "000400-alice-camera-video.mkv")} {
		_ = os.WriteFile(filepath.Join(dir, id, f), []byte(`{}`), 0o644)
	}
	c := config{passcode: testPasscode, dir: dir}
	h := routes(c, &recorder{active: map[string]*recording{}}, nil)
	if res := call(t, h, "GET", "/healthz", "", ""); res.StatusCode != 200 {
		t.Fatalf("healthz %d", res.StatusCode)
	}
	if res := call(t, h, "GET", "/api/recordings", "", ""); res.StatusCode != 401 {
		t.Fatalf("no passcode %d", res.StatusCode)
	}
	if res := call(t, h, "POST", "/api/recordings", testPasscode, `{"room":"a b"}`); res.StatusCode != 400 {
		t.Fatalf("bad room %d", res.StatusCode)
	}
	res := call(t, h, "GET", "/api/recordings/"+id+"/alice.mp4", testPasscode, "")
	if res.StatusCode != 200 || res.Header.Get("Content-Type") != "video/mp4" {
		t.Fatalf("mp4 %d %v", res.StatusCode, res.Header)
	}
	for _, path := range []string{"/api/recordings/" + id + "/000400-alice-camera-video.mkv", "/api/recordings/" + id + "/..%2fmain.go", "/api/recordings/x/alice.mp4"} {
		if res := call(t, h, "GET", path, testPasscode, ""); res.StatusCode != 404 {
			t.Errorf("%s: %d", path, res.StatusCode)
		}
	}
	h = routes(c, nil, errors.New("set HOST_PASSCODE"))
	if res := call(t, h, "GET", "/api/recordings", testPasscode, ""); res.StatusCode != 503 {
		t.Fatalf("not configured %d", res.StatusCode)
	}
}
