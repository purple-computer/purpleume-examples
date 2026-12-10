package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
)

// A well-formed secret for the tests, not a real key.
var testSecret = "pum_sk_01JZ0000000000000000000000_" + strings.Repeat("a", 43)

var testConfig = config{secret: testSecret, operatorPasscode: "operator passcode 1", robotPasscode: "robot passcode 123"}

// inRoom is a made-up room: the identities in it.
type inRoom map[string]bool

func (r inRoom) presence(_ context.Context, _, identity string) (bool, error) {
	return r[identity], nil
}

func testServer(room inRoom) *server {
	s := newServer(testConfig, purpleume.NewTokenMinter(testSecret), room.presence)
	n := 0
	s.newIdent = func() string {
		n++
		return "op-000000000000000" + string(rune('0'+n))
	}
	return s
}

func post(t *testing.T, s *server, path, passcode, body string) (int, map[string]string) {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
	if passcode != "" {
		req.Header.Set("authorization", "Bearer "+passcode)
	}
	rec := httptest.NewRecorder()
	s.routes().ServeHTTP(rec, req)
	var out map[string]string
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

type claims struct {
	Room, Sub, Name string
	Exp, Iat        int64
	MaxResolution   string `json:"maxResolution"`
	Grants          struct {
		Publish, Subscribe, Message *bool
		Sources                     []string
	}
}

func decode(t *testing.T, token string) claims {
	t.Helper()
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		t.Fatalf("not a JWT: %q", token)
	}
	raw, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		t.Fatal(err)
	}
	var c claims
	if err := json.Unmarshal(raw, &c); err != nil {
		t.Fatal(err)
	}
	return c
}

func TestRobotToken(t *testing.T) {
	s := testServer(inRoom{})
	code, body := post(t, s, "/api/robot-token", testConfig.robotPasscode, `{"robot":"robot-07"}`)
	if code != 200 {
		t.Fatalf("status %d %v", code, body)
	}
	c := decode(t, body["token"])
	if c.Room != "robot-07" || c.Sub != "robot-07" || body["room"] != "robot-07" {
		t.Errorf("room %q identity %q", c.Room, c.Sub)
	}
	g := c.Grants
	if !*g.Publish || *g.Subscribe || !*g.Message || len(g.Sources) != 1 || g.Sources[0] != "camera" {
		t.Errorf("robot grants %+v", g)
	}
	if c.Exp-c.Iat != int64(tokenTTL.Seconds()) || c.MaxResolution != "720p" {
		t.Errorf("ttl %d, maxResolution %q", c.Exp-c.Iat, c.MaxResolution)
	}
}

func TestRobotTokenNeedsTheRobotPasscode(t *testing.T) {
	s := testServer(inRoom{})
	for _, pass := range []string{"", "wrong passcode!!", testConfig.operatorPasscode} {
		if code, _ := post(t, s, "/api/robot-token", pass, `{"robot":"robot-07"}`); code != 401 {
			t.Errorf("passcode %q: status %d", pass, code)
		}
	}
	if code, _ := post(t, s, "/api/robot-token", testConfig.robotPasscode, `{"robot":"../x"}`); code != 400 {
		t.Errorf("bad robot id: status %d", code)
	}
}

func TestDriverMaySendWatcherMayNot(t *testing.T) {
	s := testServer(inRoom{})
	code, drive := post(t, s, "/api/token", testConfig.operatorPasscode, `{"robot":"robot-07","name":"Ada","role":"drive"}`)
	if code != 200 {
		t.Fatalf("drive: %d %v", code, drive)
	}
	c := decode(t, drive["token"])
	if c.Room != "robot-07" || c.Sub != drive["identity"] || c.Name != "Ada" {
		t.Errorf("driver claims %+v", c)
	}
	if *c.Grants.Publish || !*c.Grants.Subscribe || !*c.Grants.Message || len(c.Grants.Sources) != 0 {
		t.Errorf("driver grants %+v", c.Grants)
	}

	code, watch := post(t, s, "/api/token", testConfig.operatorPasscode, `{"robot":"robot-07","name":"Bo","role":"watch"}`)
	if code != 200 {
		t.Fatalf("watch: %d %v", code, watch)
	}
	w := decode(t, watch["token"])
	if *w.Grants.Publish || !*w.Grants.Subscribe || *w.Grants.Message {
		t.Errorf("watcher grants %+v", w.Grants)
	}
}

func TestOnlyOneDriverWhileTheyAreInTheRoom(t *testing.T) {
	room := inRoom{}
	s := testServer(room)
	_, ada := post(t, s, "/api/token", testConfig.operatorPasscode, `{"robot":"robot-07","name":"Ada","role":"drive"}`)
	room[ada["identity"]] = true

	code, bo := post(t, s, "/api/token", testConfig.operatorPasscode, `{"robot":"robot-07","name":"Bo","role":"drive"}`)
	if code != 409 || bo["driver"] != "Ada" {
		t.Fatalf("second driver: %d %v", code, bo)
	}
	// Another robot is free.
	if code, _ := post(t, s, "/api/token", testConfig.operatorPasscode, `{"robot":"robot-08","name":"Bo","role":"drive"}`); code != 200 {
		t.Errorf("other robot: %d", code)
	}
	// Ada reconnects: the SDK asks for a fresh token with her identity.
	if code, _ := post(t, s, "/api/token", testConfig.operatorPasscode, `{"robot":"robot-07","name":"Ada","role":"drive","identity":"`+ada["identity"]+`"}`); code != 200 {
		t.Errorf("driver's fresh token: %d", code)
	}
	// Ada leaves the room: Bo gets control.
	delete(room, ada["identity"])
	if code, _ := post(t, s, "/api/token", testConfig.operatorPasscode, `{"robot":"robot-07","name":"Bo","role":"drive"}`); code != 200 {
		t.Errorf("after the driver left: %d", code)
	}
}

func TestControlIsNotGivenWhenTheRoomCannotBeChecked(t *testing.T) {
	s := testServer(inRoom{})
	post(t, s, "/api/token", testConfig.operatorPasscode, `{"robot":"robot-07","name":"Ada","role":"drive"}`)
	s.present = func(context.Context, string, string) (bool, error) { return false, errors.New("network") }
	if code, _ := post(t, s, "/api/token", testConfig.operatorPasscode, `{"robot":"robot-07","name":"Bo","role":"drive"}`); code != 502 {
		t.Errorf("status %d", code)
	}
}

func TestOperatorTokenChecks(t *testing.T) {
	s := testServer(inRoom{})
	cases := []struct {
		pass, body string
		want       int
	}{
		{"", `{"robot":"robot-07","name":"Ada","role":"watch"}`, 401},
		{testConfig.robotPasscode, `{"robot":"robot-07","name":"Ada","role":"watch"}`, 401},
		{testConfig.operatorPasscode, `{"robot":"robot 07","name":"Ada","role":"watch"}`, 400},
		{testConfig.operatorPasscode, `{"robot":"robot-07","name":"  ","role":"watch"}`, 400},
		{testConfig.operatorPasscode, `{"robot":"robot-07","name":"Ada","role":"admin"}`, 400},
		{testConfig.operatorPasscode, `{"robot":"robot-07","name":"Ada","role":"watch","identity":"robot-07"}`, 400},
		{testConfig.operatorPasscode, `not json`, 400},
	}
	for _, c := range cases {
		if code, body := post(t, s, "/api/token", c.pass, c.body); code != c.want {
			t.Errorf("%s: status %d, want %d (%v)", c.body, code, c.want, body)
		}
	}
}

func TestNotConfigured(t *testing.T) {
	s := newServer(config{}, nil, nil)
	if code, _ := post(t, s, "/api/token", "x", `{}`); code != 500 {
		t.Errorf("status %d", code)
	}
	same := config{secret: testSecret, operatorPasscode: "same passcode 12", robotPasscode: "same passcode 12"}
	if same.check() == nil {
		t.Error("equal passcodes accepted")
	}
	rec := httptest.NewRecorder()
	s.routes().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if rec.Code != 200 {
		t.Errorf("/healthz: %d", rec.Code)
	}
}
