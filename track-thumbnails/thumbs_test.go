package main

import (
	"bytes"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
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

func TestIVFWrapsOneVP8Keyframe(t *testing.T) {
	// The start of a VP8 keyframe: 3 bytes of frame tag, the start code
	// 9d 01 2a, then width and height (14 bits each).
	frame := []byte{0x50, 0x42, 0x00, 0x9d, 0x01, 0x2a, 0x40, 0x01, 0xb4, 0x00, 0xaa, 0xbb}
	b, format, err := container(rtc.CodecVP8, frame)
	if err != nil || format != "ivf" {
		t.Fatal(format, err)
	}
	if string(b[:4]) != "DKIF" || string(b[8:12]) != "VP80" || binary.LittleEndian.Uint16(b[6:]) != 32 {
		t.Fatalf("header % x", b[:32])
	}
	if w, h := binary.LittleEndian.Uint16(b[12:]), binary.LittleEndian.Uint16(b[14:]); w != 320 || h != 180 {
		t.Fatalf("size %dx%d, want 320x180", w, h)
	}
	if binary.LittleEndian.Uint32(b[32:]) != uint32(len(frame)) || !bytes.Equal(b[44:], frame) {
		t.Fatal("frame header or frame")
	}
	if _, _, err := container("video/AV1", frame); err == nil {
		t.Fatal("an unknown codec was accepted")
	}
	if b, f, _ := container(rtc.CodecH264, frame); f != "h264" || !bytes.Equal(b, frame) {
		t.Fatal("H.264 goes to ffmpeg as it is")
	}
}

func TestFFmpegArgs(t *testing.T) {
	args := strings.Join(ffmpegArgs("ivf", 320), " ")
	for _, want := range []string{"-f ivf -i pipe:0", "-frames:v 1", "scale=320:-2", "-c:v mjpeg pipe:1"} {
		if !strings.Contains(args, want) {
			t.Errorf("%q not in %q", want, args)
		}
	}
}

func TestParamSetsCompleteAKeyframe(t *testing.T) {
	sps := []byte{0x67, 0x42, 0xc0, 0x1f}
	pps := []byte{0x68, 0xce, 0x3c, 0x80}
	idr := []byte{0x65, 0x88, 0x84}
	start := []byte{0, 0, 0, 1}
	join := func(nals ...[]byte) []byte {
		var b []byte
		for _, n := range nals {
			b = append(append(b, start...), n...)
		}
		return b
	}
	var p paramSets
	if got := p.complete(join(idr)); !bytes.Equal(got, join(idr)) {
		t.Fatal("without a stored SPS and PPS the frame stays as it is")
	}
	full := join(sps, pps, idr)
	if got := p.complete(full); !bytes.Equal(got, full) {
		t.Fatal("a complete keyframe changed")
	}
	if got := p.complete(join(idr)); !bytes.Equal(got, full) {
		t.Fatalf("SPS and PPS were not put in front: % x", got)
	}
	if n := nalUnits(append([]byte{0, 0, 1}, append(sps, append([]byte{0, 0, 0, 1}, pps...)...)...)); len(n) != 2 || !bytes.Equal(n[0], sps) || !bytes.Equal(n[1], pps) {
		t.Fatalf("nalUnits = % x", n)
	}
}

func TestWantedRooms(t *testing.T) {
	rooms := []purpleume.Room{
		{Name: "lobby-a", ParticipantCount: 2},
		{Name: "lobby-b", ParticipantCount: 0},
		{Name: "private-c", ParticipantCount: 5},
		{Name: "lobby-d", ParticipantCount: 1}, // only the watcher, already watching
		{Name: "lobby-e", ParticipantCount: 3}, // already watching
	}
	watching := map[string]bool{"lobby-d": true, "lobby-e": true}
	var names []string
	for _, r := range wanted(rooms, "lobby-", watching) {
		names = append(names, r.Name)
	}
	if !slices.Equal(names, []string{"lobby-a"}) {
		t.Fatalf("wanted = %v", names)
	}
}

func TestThumbsStore(t *testing.T) {
	dir := t.TempDir()
	_ = os.WriteFile(filepath.Join(dir, "old.jpg"), []byte("x"), 0o644)
	th, err := newThumbs(dir)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "old.jpg")); err == nil {
		t.Fatal("pictures of an earlier run are kept")
	}
	at := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	jpeg := []byte{0xff, 0xd8, 0xff, 0xd9}
	if err := th.put("lobby/one", "alice", jpeg, at); err != nil {
		t.Fatal(err)
	}
	th.setCounts([]purpleume.Room{{Name: "lobby/one", ParticipantCount: 3}, {Name: "lobby-two", ParticipantCount: 2}}, map[string]bool{"lobby/one": true, "lobby-two": true})
	list := th.list()
	if len(list) != 2 || list[0].Room != "lobby/one" || list[0].Participants != 2 || list[0].Thumbnail != "lobby_one.jpg" ||
		list[0].Showing != "alice" || !list[0].Updated.Equal(at) || list[1].Thumbnail != "" {
		t.Fatalf("list = %+v", list)
	}
	if b, _ := os.ReadFile(filepath.Join(dir, "lobby_one.jpg")); !bytes.Equal(b, jpeg) {
		t.Fatal("file content")
	}
	th.remove("lobby/one")
	if _, err := os.Stat(filepath.Join(dir, "lobby_one.jpg")); err == nil || th.list()[0].Thumbnail != "" {
		t.Fatal("remove kept the picture")
	}
	// A room that is no longer open goes from the list.
	th.setCounts(nil, map[string]bool{})
	if len(th.list()) != 0 {
		t.Fatalf("list = %+v", th.list())
	}
}

func TestRoutes(t *testing.T) {
	th, _ := newThumbs(t.TempDir())
	_ = th.put("lobby-a", "alice", []byte{0xff, 0xd8, 0xff, 0xd9}, time.Now())
	h := routes(th)
	get := func(path string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
		return rec
	}
	if r := get("/healthz"); r.Code != 200 {
		t.Fatalf("/healthz = %d", r.Code)
	}
	if r := get("/"); r.Code != 200 || !strings.Contains(r.Body.String(), "Live rooms") {
		t.Fatalf("/ = %d", r.Code)
	}
	var body struct{ Rooms []roomInfo }
	if r := get("/api/rooms"); r.Code != 200 || json.Unmarshal(r.Body.Bytes(), &body) != nil || len(body.Rooms) != 1 || body.Rooms[0].Thumbnail != "lobby-a.jpg" {
		t.Fatalf("/api/rooms = %s", r.Body)
	}
	if r := get("/thumbnails/lobby-a.jpg"); r.Code != 200 || r.Header().Get("Content-Type") != "image/jpeg" {
		t.Fatalf("thumbnail = %d", r.Code)
	}
	for _, p := range []string{"/thumbnails/nope.jpg", "/thumbnails/..%2fsecret.jpg", "/thumbnails/lobby-a.png"} {
		if r := get(p); r.Code != 404 {
			t.Errorf("%s = %d", p, r.Code)
		}
	}
}

func TestRank(t *testing.T) {
	if rank(nil) != 0 {
		t.Fatal("nil")
	}
	if best(nil) != nil {
		t.Fatal("nobody")
	}
}

// The watcher's token lets it receive and nothing else.
func TestTokenOnlyReceives(t *testing.T) {
	s := &service{minter: purpleume.NewTokenMinter(testSecret), identity: "thumb-bot", resolution: "720p"}
	token, err := s.mintToken("lobby-a")
	if err != nil {
		t.Fatal(err)
	}
	payload, _ := base64.RawURLEncoding.DecodeString(strings.Split(token, ".")[1])
	var c purpleume.Claims
	if err := json.Unmarshal(payload, &c); err != nil {
		t.Fatal(err)
	}
	g := c.Grants
	if c.Room != "lobby-a" || c.Identity != "thumb-bot" || c.MaxResolution != "720p" || g == nil ||
		g.Publish == nil || *g.Publish || g.Subscribe == nil || !*g.Subscribe || g.Message == nil || *g.Message || len(g.Sources) != 0 {
		t.Fatalf("claims = %+v grants = %+v", c, g)
	}
}

func TestConfigCheck(t *testing.T) {
	for name, c := range map[string]config{
		"no secret":  {prefix: "lobby-", resolution: "720p", every: 10 * time.Second, ffmpeg: "ffmpeg"},
		"no prefix":  {secret: testSecret, resolution: "720p", every: 10 * time.Second, ffmpeg: "ffmpeg"},
		"audio room": {secret: testSecret, prefix: "lobby-", resolution: "audio", every: 10 * time.Second, ffmpeg: "ffmpeg"},
		"too often":  {secret: testSecret, prefix: "lobby-", resolution: "720p", every: time.Second, ffmpeg: "ffmpeg"},
		"bad secret": {secret: "x", prefix: "lobby-", resolution: "720p", every: 10 * time.Second, ffmpeg: "ffmpeg"},
		"no ffmpeg":  {secret: testSecret, prefix: "lobby-", resolution: "720p", every: 10 * time.Second, ffmpeg: "no-such-ffmpeg-here"},
	} {
		if c.check() == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}
