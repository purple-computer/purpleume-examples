package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
	"github.com/purple-computer/purpleume-go-sdk/rtc"
)

// A made-up secret of the right shape: tokens are signed locally, so no
// request goes to purpleUMe.
const testSecret = "pum_sk_01JZ0000000000000000000000_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

func testConfig() config {
	return config{
		secret: testSecret, stage: "townhall-stage", audience: []string{"townhall-a", "townhall-b"},
		sources:         []purpleume.TrackSource{purpleume.SourceCamera, purpleume.SourceMicrophone},
		resolution:      purpleume.Resolution720p,
		speakerPasscode: "speaker passcode 01", audiencePasscode: "audience passcode 01",
	}
}

func claims(t *testing.T, token string) map[string]any {
	t.Helper()
	b, err := base64.RawURLEncoding.DecodeString(strings.Split(token, ".")[1])
	if err != nil {
		t.Fatal(err)
	}
	c := map[string]any{}
	_ = json.Unmarshal(b, &c)
	return c
}

func TestConfigFromEnvironment(t *testing.T) {
	t.Setenv("PURPLEUME_API_SECRET", testSecret)
	t.Setenv("STAGE_ROOM", "stage")
	t.Setenv("AUDIENCE_ROOMS", " a, b ,a,,")
	t.Setenv("RELAY_SOURCES", "")
	c, err := loadConfig()
	if err != nil {
		t.Fatal(err)
	}
	if strings.Join(c.audience, "|") != "a|b" || len(c.sources) != 3 || c.resolution != "720p" {
		t.Fatalf("%+v", c)
	}
	t.Setenv("AUDIENCE_ROOMS", "stage")
	if _, err := loadConfig(); err == nil {
		t.Fatal("the stage as an audience room was accepted")
	}
	t.Setenv("AUDIENCE_ROOMS", "a")
	t.Setenv("RELAY_SOURCES", "camera,webcam")
	if _, err := loadConfig(); err == nil {
		t.Fatal("an unknown source was accepted")
	}
	t.Setenv("RELAY_SOURCES", "screen")
	if c, _ := loadConfig(); !c.relays(rtc.SourceScreen) || c.relays(rtc.SourceCamera) {
		t.Fatal("relays")
	}
}

func TestRelayTokens(t *testing.T) {
	r := &relay{cfg: testConfig(), minter: purpleume.NewTokenMinter(testSecret)}
	stage, err := r.stageToken(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	c := claims(t, stage)
	g := c["grants"].(map[string]any)
	if c["room"] != "townhall-stage" || c["sub"] != relayIdentity || g["publish"] != false || g["subscribe"] != true {
		t.Fatalf("stage token %v", c)
	}
	aud, err := r.audienceToken("townhall-a", "ana", "Ana")(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	c = claims(t, aud)
	g = c["grants"].(map[string]any)
	if c["room"] != "townhall-a" || c["sub"] != "stage:ana" || c["name"] != "Ana" || g["publish"] != true || g["subscribe"] != false {
		t.Fatalf("audience token %v", c)
	}
	if len(g["sources"].([]any)) != 2 || c["maxResolution"] != "720p" {
		t.Fatalf("audience token %v", c)
	}
}

func TestVideoGate(t *testing.T) {
	g := videoGate{video: true, waiting: true}
	steps := []struct {
		key         bool
		lost        int
		write, wait bool
	}{
		{false, 0, false, true}, // no keyframe yet: hold and ask
		{true, 0, true, false},  // keyframe: write from here
		{false, 0, true, false},
		{false, 3, false, true}, // packets lost: hold until the next keyframe
		{false, 0, false, true},
		{true, 0, true, false},
	}
	for i, s := range steps {
		write, ask := g.next(s.key, s.lost)
		if write != s.write || ask != s.wait {
			t.Fatalf("step %d: write %t ask %t", i, write, ask)
		}
	}
	audio := videoGate{}
	if write, ask := audio.next(false, 5); !write || ask {
		t.Fatal("audio is always written")
	}
}

func TestKeyframeAsksOncePerSecond(t *testing.T) {
	var k keyframeAsks
	now := time.Now()
	if !k.allow(now) || k.allow(now.Add(500*time.Millisecond)) || !k.allow(now.Add(1100*time.Millisecond)) {
		t.Fatal("at most one ask per second")
	}
}

func post(h http.Handler, body any) *httptest.ResponseRecorder {
	b, _ := json.Marshal(body)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("POST", "/api/token", bytes.NewReader(b)))
	return w
}

func TestPageTokens(t *testing.T) {
	s := &server{cfg: testConfig(), minter: purpleume.NewTokenMinter(testSecret)}
	h := s.routes()
	w := post(h, map[string]string{"room": "townhall-stage", "name": "Sara", "passcode": "speaker passcode 01"})
	if w.Code != 200 {
		t.Fatalf("speaker: %d %s", w.Code, w.Body)
	}
	var out struct{ Token string }
	_ = json.Unmarshal(w.Body.Bytes(), &out)
	c := claims(t, out.Token)
	if c["room"] != "townhall-stage" || !strings.HasPrefix(c["sub"].(string), "user-") || c["maxResolution"] != "720p" {
		t.Fatalf("speaker claims %v", c)
	}
	if w := post(h, map[string]string{"room": "townhall-b", "name": "Bo", "passcode": "audience passcode 01"}); w.Code != 200 {
		t.Fatalf("audience: %d", w.Code)
	}
	for _, tc := range []struct {
		body map[string]string
		code int
	}{
		{map[string]string{"room": "townhall-stage", "name": "Eve", "passcode": "audience passcode 01"}, 403}, // the audience's passcode does not open the stage
		{map[string]string{"room": "townhall-a", "name": "Eve", "passcode": ""}, 403},
		{map[string]string{"room": "other-room", "name": "Eve", "passcode": "speaker passcode 01"}, 404},
		{map[string]string{"room": "townhall-a", "name": "", "passcode": "audience passcode 01"}, 400},
	} {
		if w := post(h, tc.body); w.Code != tc.code {
			t.Errorf("%v: %d, want %d", tc.body, w.Code, tc.code)
		}
	}
}

func TestShortPasscodeOpensNothing(t *testing.T) {
	cfg := testConfig()
	cfg.audiencePasscode = "short"
	s := &server{cfg: cfg, minter: purpleume.NewTokenMinter(testSecret)}
	if w := post(s.routes(), map[string]string{"room": "townhall-a", "name": "Eve", "passcode": "short"}); w.Code != 403 {
		t.Fatalf("%d", w.Code)
	}
}

func TestHealthzWithoutSettings(t *testing.T) {
	s := &server{state: "not_configured"}
	for _, path := range []string{"/healthz", "/status", "/"} {
		w := httptest.NewRecorder()
		s.routes().ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != 200 {
			t.Errorf("%s: %d", path, w.Code)
		}
	}
}
