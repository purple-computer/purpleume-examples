package main

import (
	"bytes"
	"encoding/base64"
	"encoding/binary"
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
)

// A secret of the right shape; it belongs to no project.
const testSecret = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"

// A 20 ms Opus packet as a browser sends it (SILK wideband, config 9), with
// made-up payload bytes: the recorder never decodes it.
var voice = []byte{0x48, 0x01, 0x02, 0x03, 0x04}

type page struct {
	flags   byte
	granule uint64
	serial  uint32
	seq     uint32
	packet  []byte
}

// readPages parses an Ogg stream and checks every page's checksum.
func readPages(t *testing.T, b []byte) []page {
	t.Helper()
	var pages []page
	for len(b) > 0 {
		if len(b) < 27 || string(b[:4]) != "OggS" {
			t.Fatalf("no page at %d bytes from the end", len(b))
		}
		n := int(b[26])
		size := 0
		for _, l := range b[27 : 27+n] {
			size += int(l)
		}
		total := 27 + n + size
		raw := append([]byte(nil), b[:total]...)
		want := binary.LittleEndian.Uint32(raw[22:])
		binary.LittleEndian.PutUint32(raw[22:], 0)
		if got := oggCRC(raw); got != want {
			t.Fatalf("page %d: checksum %08x, want %08x", len(pages), want, got)
		}
		pages = append(pages, page{
			flags: b[5], granule: binary.LittleEndian.Uint64(b[6:]), serial: binary.LittleEndian.Uint32(b[14:]),
			seq: binary.LittleEndian.Uint32(b[18:]), packet: b[27+n : total],
		})
		b = b[total:]
	}
	return pages
}

func TestOggOpusFile(t *testing.T) {
	var buf bytes.Buffer
	o, err := newOggOpus(&buf, 7)
	if err != nil {
		t.Fatal(err)
	}
	big := bytes.Repeat([]byte{0x48}, 600) // needs three lacing values: 255, 255, 90
	for _, p := range [][]byte{voice, big, silenceFrame} {
		if err := o.write(p, 20*time.Millisecond); err != nil {
			t.Fatal(err)
		}
	}
	if o.duration() != 60*time.Millisecond {
		t.Fatalf("duration = %v", o.duration())
	}
	if err := o.close(); err != nil {
		t.Fatal(err)
	}
	if o.write(voice, 20*time.Millisecond) == nil {
		t.Fatal("write after close was accepted")
	}

	pages := readPages(t, buf.Bytes())
	if len(pages) != 5 {
		t.Fatalf("%d pages, want 2 headers and 3 packets", len(pages))
	}
	head := pages[0].packet
	if pages[0].flags != 0x02 || string(head[:8]) != "OpusHead" || head[9] != 1 ||
		binary.LittleEndian.Uint16(head[10:]) != preSkip || binary.LittleEndian.Uint32(head[12:]) != 48000 {
		t.Fatalf("OpusHead page = %+v", pages[0])
	}
	if !bytes.HasPrefix(pages[1].packet, []byte("OpusTags")) || pages[1].granule != 0 {
		t.Fatalf("OpusTags page = %+v", pages[1])
	}
	for i, p := range pages {
		if p.serial != 7 || p.seq != uint32(i) {
			t.Fatalf("page %d: serial %d, sequence %d", i, p.serial, p.seq)
		}
	}
	// The granule position counts 48 kHz samples to the end of each packet.
	for i, want := range []uint64{960, 1920, 2880} {
		if pages[2+i].granule != want {
			t.Fatalf("packet %d: granule %d, want %d", i, pages[2+i].granule, want)
		}
	}
	if !bytes.Equal(pages[3].packet, big) || !bytes.Equal(pages[4].packet, silenceFrame) {
		t.Fatal("packets changed on the way")
	}
	if pages[4].flags != 0x04 || pages[3].flags != 0 {
		t.Fatalf("only the last page ends the stream: flags %x %x", pages[3].flags, pages[4].flags)
	}
}

// packets returns the audio packets of a speaker's file.
func packets(t *testing.T, path string) [][]byte {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var out [][]byte
	for _, p := range readPages(t, b)[2:] {
		out = append(out, p.packet)
	}
	return out
}

func countSilence(ps [][]byte) (silent, spoken int) {
	for _, p := range ps {
		if bytes.Equal(p, silenceFrame) {
			silent++
		} else {
			spoken++
		}
	}
	return
}

func TestSpeakerKeepsTheSharedTimeline(t *testing.T) {
	start := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	path := filepath.Join(t.TempDir(), "alice.ogg")
	s, err := newSpeaker(path, start, 1)
	if err != nil {
		t.Fatal(err)
	}
	at := start.Add(time.Second) // Alice's first word comes a second in
	for range 50 {               // one second of speech, packets on time
		at = at.Add(20 * time.Millisecond)
		if err := s.write(voice, at); err != nil {
			t.Fatal(err)
		}
	}
	// Jitter: a packet 100 ms late is not a gap.
	if err := s.write(voice, at.Add(120*time.Millisecond)); err != nil {
		t.Fatal(err)
	}
	at = at.Add(20 * time.Millisecond)
	// Muted for three seconds: nothing arrives, then speech again.
	at = at.Add(3 * time.Second)
	if err := s.write(voice, at); err != nil {
		t.Fatal(err)
	}
	// The recording ends at 6 s.
	if err := s.finish(start.Add(6 * time.Second)); err != nil {
		t.Fatal(err)
	}
	if s.FirstAudio != 1.02 {
		t.Fatalf("first audio at %v s", s.FirstAudio)
	}
	if s.Seconds != 6 {
		t.Fatalf("file lasts %v s, want the 6 s of the recording", s.Seconds)
	}
	ps := packets(t, path)
	silent, spoken := countSilence(ps)
	if spoken != 52 || silent != 300-52 {
		t.Fatalf("%d spoken and %d silent packets", spoken, silent)
	}
	// One second of silence comes before the first word.
	if s, _ := countSilence(ps[:50]); s != 50 || bytes.Equal(ps[50], silenceFrame) {
		t.Fatalf("the file does not start with a second of silence")
	}
}

func TestSpeakerIgnoresEmptyPackets(t *testing.T) {
	s, err := newSpeaker(filepath.Join(t.TempDir(), "a.ogg"), time.Now(), 1)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.write(nil, time.Now()); err != nil || s.heard {
		t.Fatalf("an empty packet counted: %v", err)
	}
	_ = s.finish(time.Now())
}

func TestRecordingFilesAndManifest(t *testing.T) {
	start := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	rec, err := newRecording(t.TempDir(), "show: 42", start)
	if err != nil {
		t.Fatal(err)
	}
	if rec.ID != "show_42-20261209-100000" || !recID.MatchString(rec.ID) {
		t.Fatalf("id = %q", rec.ID)
	}
	a, _ := rec.speakerFor("guest/1", "Ann")
	b, _ := rec.speakerFor("guest:1", "Bob") // the same file name after cleaning
	again, _ := rec.speakerFor("guest/1", "Ann")
	if a != again || a.File != "guest_1.ogg" || b.File != "guest_1-2.ogg" {
		t.Fatalf("files %q %q", a.File, b.File)
	}
	if err := a.write(voice, start.Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	if err := rec.finish(start.Add(2 * time.Second)); err != nil {
		t.Fatal(err)
	}
	var m struct {
		ID       string `json:"id"`
		Room     string `json:"room"`
		Ended    string `json:"ended"`
		Speakers []struct {
			Identity, Name, File string
			Seconds              float64
		} `json:"speakers"`
	}
	raw, err := os.ReadFile(filepath.Join(rec.dir, "manifest.json"))
	if err != nil || json.Unmarshal(raw, &m) != nil {
		t.Fatalf("manifest: %v %s", err, raw)
	}
	if m.Room != "show: 42" || m.Ended != "2026-12-09T10:00:02Z" || len(m.Speakers) != 2 ||
		m.Speakers[0].Name != "Ann" || m.Speakers[0].Seconds != 2 || m.Speakers[1].Seconds != 2 {
		t.Fatalf("manifest = %+v", m)
	}
	for _, f := range []string{"guest_1.ogg", "guest_1-2.ogg"} {
		if !fileName.MatchString(f) {
			t.Fatalf("%s would not be served", f)
		}
	}
}

func TestSafeName(t *testing.T) {
	for in, want := range map[string]string{"alice": "alice", "a b/../c": "a_b_c", "": "unnamed", "///": "unnamed", "日本": "unnamed"} {
		if got := safeName(in); got != want {
			t.Errorf("safeName(%q) = %q, want %q", in, got, want)
		}
	}
	if len(safeName(strings.Repeat("x", 200))) != 64 {
		t.Error("long names are not cut")
	}
}

// The recorder's token lets it receive and nothing else.
func TestTokenOnlyReceives(t *testing.T) {
	rc := &recorder{minter: purpleume.NewTokenMinter(testSecret), identity: "notetaker", resolution: "audio"}
	token, err := rc.mintToken("show")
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
	if claims.Room != "show" || claims.Identity != "notetaker" || claims.MaxResolution != "audio" || g == nil ||
		g.Publish == nil || *g.Publish || g.Subscribe == nil || !*g.Subscribe || g.Message == nil || *g.Message || len(g.Sources) != 0 {
		t.Fatalf("claims = %+v grants = %+v", claims, g)
	}
}

func TestConfigCheck(t *testing.T) {
	ai := aiConfig{baseURL: "http://127.0.0.1:9/v1", sttModel: "whisper-1", chatModel: "gpt-4o-mini"}
	ok := config{secret: testSecret, passcode: "host-passcode-1", resolution: "720p", ai: ai}
	if err := ok.check(); err != nil {
		t.Fatal(err)
	}
	for name, c := range map[string]config{
		"no secret":      {passcode: "host-passcode-1", resolution: "720p", ai: ai},
		"bad secret":     {secret: "x", passcode: "host-passcode-1", resolution: "720p", ai: ai},
		"short passcode": {secret: testSecret, passcode: "short", resolution: "720p", ai: ai},
		"bad resolution": {secret: testSecret, passcode: "host-passcode-1", resolution: "480p", ai: ai},
		"no AI server":   {secret: testSecret, passcode: "host-passcode-1", resolution: "720p"},
		"no chat model":  {secret: testSecret, passcode: "host-passcode-1", resolution: "720p", ai: aiConfig{baseURL: ai.baseURL, sttModel: "w"}},
	} {
		if c.check() == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

func do(h http.Handler, method, path, auth, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if auth != "" {
		req.Header.Set("Authorization", auth)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestRoutes(t *testing.T) {
	dir := t.TempDir()
	c := config{secret: testSecret, passcode: "host-passcode-1", dir: dir, resolution: "720p"}
	rc := &recorder{minter: purpleume.NewTokenMinter(testSecret), root: dir, identity: "notetaker", active: map[string]*recording{}}
	h := routes(c, rc, nil)
	const auth = "Bearer host-passcode-1"

	if r := do(h, "GET", "/healthz", "", ""); r.Code != 200 {
		t.Fatalf("/healthz = %d", r.Code)
	}
	if r := do(h, "GET", "/", "", ""); r.Code != 200 || !strings.Contains(r.Body.String(), "Start the notetaker") {
		t.Fatalf("/ = %d", r.Code)
	}
	// Every API route needs the passcode, checked before anything else.
	for _, rt := range [][2]string{{"GET", "/api/recordings"}, {"POST", "/api/recordings"}, {"POST", "/api/recordings/stop"}, {"GET", "/api/recordings/x-20261209-100000/a.ogg"}} {
		for _, a := range []string{"", "Bearer wrong-passcode", "host-passcode-1"} {
			if r := do(h, rt[0], rt[1], a, `{"room":"show"}`); r.Code != http.StatusUnauthorized {
				t.Fatalf("%s %s with %q = %d", rt[0], rt[1], a, r.Code)
			}
		}
	}
	if r := do(h, "POST", "/api/recordings", auth, `{"room":"../etc"}`); r.Code != http.StatusBadRequest {
		t.Fatalf("bad room = %d", r.Code)
	}
	if r := do(h, "POST", "/api/recordings/stop", auth, `{"room":"show"}`); r.Code != http.StatusNotFound {
		t.Fatalf("stop without a recording = %d", r.Code)
	}

	// A finished recording is listed and its files can be downloaded.
	start := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	rec, _ := newRecording(dir, "show", start)
	sp, _ := rec.speakerFor("alice", "Alice")
	_ = sp.write(voice, start.Add(500*time.Millisecond))
	if err := rec.finish(start.Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	r := do(h, "GET", "/api/recordings", auth, "")
	if r.Code != 200 || !strings.Contains(r.Body.String(), `"file":"alice.ogg"`) {
		t.Fatalf("list = %d %s", r.Code, r.Body)
	}
	r = do(h, "GET", "/api/recordings/"+rec.ID+"/alice.ogg", auth, "")
	if r.Code != 200 || r.Header().Get("Content-Type") != "audio/ogg" || !bytes.HasPrefix(r.Body.Bytes(), []byte("OggS")) {
		t.Fatalf("download = %d %q", r.Code, r.Header().Get("Content-Type"))
	}
	for _, p := range []string{"/api/recordings/" + rec.ID + "/..%2fmanifest.json", "/api/recordings/" + rec.ID + "/alice.mp3", "/api/recordings/nope/alice.ogg", "/api/recordings/" + rec.ID + "/bob.ogg"} {
		if r := do(h, "GET", p, auth, ""); r.Code != http.StatusNotFound {
			t.Errorf("%s = %d", p, r.Code)
		}
	}
}

func TestRoutesWithoutConfiguration(t *testing.T) {
	h := routes(config{}, nil, errors.New("set PURPLEUME_API_SECRET"))
	if r := do(h, "GET", "/healthz", "", ""); r.Code != 200 {
		t.Fatalf("/healthz = %d", r.Code)
	}
	r := do(h, "GET", "/api/recordings", "Bearer x", "")
	body, _ := io.ReadAll(r.Body)
	if r.Code != http.StatusServiceUnavailable || !strings.Contains(string(body), "PURPLEUME_API_SECRET") {
		t.Fatalf("= %d %s", r.Code, body)
	}
}
