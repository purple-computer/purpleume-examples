package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
	"github.com/purple-computer/purpleume-go-sdk/rtc"
)

// A made-up secret of the right shape. Tokens are signed locally: no network.
const testSecret = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"

// 20 ms Opus packets: what silence and speech look like in size.
var (
	quiet = []byte{0xf8, 0xff, 0xfe}
	loud  = append([]byte{0xf8}, bytes.Repeat([]byte{0x5a}, 79)...)
)

func packets(p []byte, d time.Duration) [][]byte {
	out := make([][]byte, d/(20*time.Millisecond))
	for i := range out {
		out[i] = p
	}
	return out
}

func join(parts ...[][]byte) [][]byte {
	var out [][]byte
	for _, p := range parts {
		out = append(out, p...)
	}
	return out
}

func feedAll(t *turns, in [][]byte) (events []turnEvent, utterances [][][]byte) {
	for _, p := range in {
		ev, u := t.feed(p)
		if ev != turnNone {
			events = append(events, ev)
		}
		if u != nil {
			utterances = append(utterances, u)
		}
	}
	return
}

func TestTurns(t *testing.T) {
	events, utterances := feedAll(&turns{speechBytes: 40}, join(packets(quiet, time.Second), packets(loud, 1500*time.Millisecond), packets(quiet, time.Second)))
	if len(events) != 2 || events[0] != turnStart || events[1] != turnDone || len(utterances) != 1 {
		t.Fatalf("events %v, %d utterances", events, len(utterances))
	}
	// The speech, a little from before it and the quiet that ended it.
	if n := len(utterances[0]); n < 75+35 || n > 75+15+36 {
		t.Errorf("utterance of %d packets", n)
	}
}

func TestTurnsIgnoresClicksAndQuiet(t *testing.T) {
	events, utterances := feedAll(&turns{speechBytes: 40}, join(packets(quiet, 2*time.Second), packets(loud, 100*time.Millisecond), packets(quiet, time.Second)))
	if len(utterances) != 0 || len(events) != 2 {
		t.Errorf("a click: events %v, %d utterances", events, len(utterances))
	}
	events, _ = feedAll(&turns{speechBytes: 40}, packets(quiet, 3*time.Second))
	if len(events) != 0 {
		t.Errorf("quiet: events %v", events)
	}
}

func TestTurnsCutsLongSpeech(t *testing.T) {
	_, utterances := feedAll(&turns{speechBytes: 40}, packets(loud, turnLongest+time.Second))
	if len(utterances) != 1 {
		t.Fatalf("%d utterances", len(utterances))
	}
}

func TestOggRoundTrip(t *testing.T) {
	big := bytes.Repeat([]byte{0xf8, 1, 2}, 200) // 600 bytes: spans lacing values
	in := [][]byte{quiet, loud, big}
	file := oggFile(in, 7)
	if !bytes.HasPrefix(file, []byte("OggS")) {
		t.Fatal("not Ogg")
	}
	out, err := oggPackets(file)
	if err != nil {
		t.Fatal(err)
	}
	if len(out) != 3 || !bytes.Equal(out[0], quiet) || !bytes.Equal(out[1], loud) || !bytes.Equal(out[2], big) {
		t.Errorf("got %d packets back", len(out))
	}
	if _, err := oggPackets([]byte("RIFF....WAVEfmt ")); err == nil {
		t.Error("a WAV file was read as Ogg")
	}
}

// fakeAI is a made-up OpenAI-style server.
func fakeAI(t *testing.T, seen *[]string) *httptest.Server {
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		*seen = append(*seen, r.URL.Path)
		if r.Header.Get("Authorization") != "Bearer test-key" {
			t.Errorf("%s without the key", r.URL.Path)
		}
		switch r.URL.Path {
		case "/v1/audio/transcriptions":
			f, h, err := r.FormFile("file")
			if err != nil || h.Header.Get("Content-Type") != "audio/ogg" || r.FormValue("model") != "stt" {
				t.Errorf("transcription request: %v %v", err, h)
			} else if b, _ := io.ReadAll(f); !bytes.HasPrefix(b, []byte("OggS")) {
				t.Error("not an Ogg file")
			}
			_ = json.NewEncoder(w).Encode(map[string]string{"text": "What time is it?"})
		case "/v1/chat/completions":
			var req struct {
				Model    string        `json:"model"`
				Messages []chatMessage `json:"messages"`
			}
			_ = json.NewDecoder(r.Body).Decode(&req)
			if req.Model != "chat" || req.Messages[0].Role != "system" || req.Messages[len(req.Messages)-1].Content != "What time is it?" {
				t.Errorf("chat request %+v", req)
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": chatMessage{"assistant", "Time for lunch."}}}})
		case "/v1/audio/speech":
			var req map[string]string
			_ = json.NewDecoder(r.Body).Decode(&req)
			if req["response_format"] != "opus" || req["input"] != "Time for lunch." {
				t.Errorf("speech request %v", req)
			}
			_, _ = w.Write(oggFile(packets(loud, 400*time.Millisecond), 3))
		default:
			http.NotFound(w, r)
		}
	}))
}

type fakeVoice struct {
	mu      sync.Mutex
	pushed  [][]byte
	cleared int
}

func (v *fakeVoice) Push(ctx context.Context, data []byte, d time.Duration) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	v.pushed = append(v.pushed, data)
	return nil
}
func (v *fakeVoice) Clear()                          { v.mu.Lock(); v.cleared++; v.mu.Unlock() }
func (v *fakeVoice) Drain(ctx context.Context) error { return ctx.Err() }

type fakeRoom struct {
	mu   sync.Mutex
	sent []rtc.Message
}

func (r *fakeRoom) SendMessage(ctx context.Context, payload string, opts *rtc.MessageOptions) (rtc.SentMessage, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.sent = append(r.sent, rtc.Message{Payload: payload, Topic: opts.Topic})
	return rtc.SentMessage{Recipients: 1}, nil
}

func (r *fakeRoom) topic(topic string) []map[string]any {
	r.mu.Lock()
	defer r.mu.Unlock()
	var out []map[string]any
	for _, m := range r.sent {
		if m.Topic == topic {
			var body map[string]any
			_ = json.Unmarshal([]byte(m.Payload), &body)
			out = append(out, body)
		}
	}
	return out
}

// samples plays packets like a remote track, then io.EOF.
func samples(in [][]byte) func(context.Context) (*rtc.Sample, error) {
	i := 0
	return func(context.Context) (*rtc.Sample, error) {
		if i == len(in) {
			return nil, io.EOF
		}
		i++
		return &rtc.Sample{Data: in[i-1], Duration: 20 * time.Millisecond}, nil
	}
}

func TestEchoSaysBackWhatItHeard(t *testing.T) {
	v, room := &fakeVoice{}, &fakeRoom{}
	a := &agent{mode: "echo", voice: v, room: room}
	heard := join(packets(quiet, 500*time.Millisecond), packets(loud, time.Second), packets(quiet, time.Second))
	a.listen(context.Background(), "caller-1", samples(heard), 40)
	a.replies.Wait()
	if len(v.pushed) < 50 {
		t.Errorf("%d packets said back", len(v.pushed))
	}
	states := room.topic("agent.state")
	if len(states) < 3 || states[len(states)-2]["state"] != "speaking" || states[len(states)-1]["state"] != "listening" {
		t.Errorf("states %v", states)
	}
}

func TestLLMTurn(t *testing.T) {
	var seen []string
	srv := fakeAI(t, &seen)
	defer srv.Close()
	v, room := &fakeVoice{}, &fakeRoom{}
	ai := newAIClient(aiConfig{baseURL: srv.URL + "/v1/", apiKey: "test-key", sttModel: "stt", chatModel: "chat", ttsModel: "tts", ttsVoice: "alloy"})
	a := &agent{mode: "llm", ai: ai, voice: v, room: room}
	a.listen(context.Background(), "caller-1", samples(join(packets(loud, time.Second), packets(quiet, time.Second))), 40)
	a.replies.Wait()
	if strings.Join(seen, " ") != "/v1/audio/transcriptions /v1/chat/completions /v1/audio/speech" {
		t.Errorf("requests %v", seen)
	}
	if len(v.pushed) != 20 {
		t.Errorf("%d packets of speech, want 20", len(v.pushed))
	}
	lines := room.topic("transcript")
	if len(lines) != 2 || lines[0]["text"] != "What time is it?" || lines[0]["speaker"] != "caller-1" || lines[1]["text"] != "Time for lunch." {
		t.Errorf("transcript %v", lines)
	}
	if len(a.history) != 2 {
		t.Errorf("history %v", a.history)
	}
}

func TestBargeIn(t *testing.T) {
	v, room := &fakeVoice{}, &fakeRoom{}
	a := &agent{mode: "echo", voice: v, room: room}
	ctx := context.Background()
	a.startReply(ctx, "caller-1", packets(loud, time.Second)) // waits half a second before speaking
	a.interrupt(ctx)                                          // the caller starts talking again
	a.replies.Wait()
	if len(v.pushed) != 0 || v.cleared != 1 {
		t.Errorf("after an interruption: %d packets sent, cleared %d times", len(v.pushed), v.cleared)
	}
}

func TestTokens(t *testing.T) {
	minter := purpleume.NewTokenMinter(testSecret)
	tok, err := agentToken(minter, "call-0123abcd")
	if err != nil {
		t.Fatal(err)
	}
	d, _ := purpleume.DecodeToken(tok)
	g := d.Claims.Grants
	if d.Claims.Identity != "agent" || d.Claims.MaxResolution != purpleume.ResolutionAudio || !*g.Publish || !*g.Subscribe || !*g.Message ||
		len(g.Sources) != 1 || g.Sources[0] != purpleume.SourceMicrophone {
		t.Errorf("agent claims %+v grants %+v", d.Claims, g)
	}
	tok, _ = callerToken(minter, "call-0123abcd", "caller-abcdef")
	d, _ = purpleume.DecodeToken(tok)
	g = d.Claims.Grants
	if d.Claims.Identity != "caller-abcdef" || *g.Message || !*g.Publish || d.Claims.ExpiresAt-d.Claims.IssuedAt != 600 {
		t.Errorf("caller claims %+v grants %+v", d.Claims, g)
	}
}

func TestConfig(t *testing.T) {
	good := config{secret: testSecret, passcode: "correct horse battery", mode: "echo"}
	if err := good.check(); err != nil {
		t.Errorf("echo: %v", err)
	}
	for name, c := range map[string]config{
		"no secret":     {passcode: good.passcode, mode: "echo"},
		"bad secret":    {secret: "pum_sk_x", passcode: good.passcode, mode: "echo"},
		"short code":    {secret: testSecret, passcode: "short", mode: "echo"},
		"unknown mode":  {secret: testSecret, passcode: good.passcode, mode: "chat"},
		"llm, no model": {secret: testSecret, passcode: good.passcode, mode: "llm", ai: aiConfig{baseURL: "http://127.0.0.1:8000/v1"}},
	} {
		if c.check() == nil {
			t.Errorf("%s: accepted", name)
		}
	}
	err := config{secret: testSecret, passcode: good.passcode, mode: "llm"}.check()
	if err == nil || !strings.Contains(err.Error(), "OPENAI_STT_MODEL") {
		t.Errorf("llm without settings: %v", err)
	}
}

func post(t *testing.T, h http.Handler, body string) (int, map[string]string) {
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("POST", "/api/call", strings.NewReader(body)))
	var out map[string]string
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

func TestRoutes(t *testing.T) {
	c := config{secret: testSecret, passcode: "correct horse battery", mode: "echo"}
	release := make(chan struct{})
	var started []string
	var mu sync.Mutex
	cs := &calls{rooms: map[string]string{}, max: 1, start: func(room, caller string) {
		mu.Lock()
		started = append(started, room)
		mu.Unlock()
		<-release // the agent stays until the test ends
	}}
	defer close(release)
	h := routes(c, nil, purpleume.NewTokenMinter(testSecret), cs)

	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", "/healthz", nil))
	if rec.Code != 200 {
		t.Errorf("/healthz %d", rec.Code)
	}
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", "/", nil))
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), "@purpleume/rtc") {
		t.Errorf("page %d", rec.Code)
	}
	if code, _ := post(t, h, `{"passcode":"wrong"}`); code != 401 {
		t.Errorf("wrong passcode: %d", code)
	}
	code, call := post(t, h, `{"passcode":"correct horse battery"}`)
	if code != 200 || !callRoom.MatchString(call["room"]) || call["agent"] != "agent" || call["mode"] != "echo" {
		t.Fatalf("call: %d %v", code, call)
	}
	d, _ := purpleume.DecodeToken(call["token"])
	if d.Claims.Room != call["room"] || d.Claims.Identity != call["identity"] {
		t.Errorf("token for %s/%s", d.Claims.Room, d.Claims.Identity)
	}
	if code, _ := post(t, h, `{"passcode":"correct horse battery"}`); code != 503 {
		t.Errorf("busy: %d", code)
	}
	code, again := post(t, h, `{"passcode":"correct horse battery","room":"`+call["room"]+`","identity":"`+call["identity"]+`"}`)
	if code != 200 || again["token"] == "" {
		t.Errorf("new token for the same call: %d", code)
	}
	if code, _ := post(t, h, `{"passcode":"correct horse battery","room":"`+call["room"]+`","identity":"agent"}`); code != 404 {
		t.Errorf("token as the agent: %d", code)
	}
	if code, _ := post(t, h, `{"passcode":"correct horse battery","room":"call-ffffffff","identity":"caller-abcdef"}`); code != 404 {
		t.Errorf("token for another room: %d", code)
	}
	time.Sleep(10 * time.Millisecond)
	mu.Lock()
	if len(started) != 1 || started[0] != call["room"] {
		t.Errorf("agents started: %v", started)
	}
	mu.Unlock()

	broken := routes(config{}, config{}.check(), nil, cs)
	if code, _ := post(t, broken, `{"passcode":"x"}`); code != 503 {
		t.Errorf("not configured: %d", code)
	}
}
