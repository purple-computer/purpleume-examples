package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
var testEnv = map[string]string{
	"PURPLEUME_API_SECRET": "pum_sk_01JZ0000000000000000000000_" + strings.Repeat("a", 43),
	"CALL_PASSCODE":        "correct horse battery",
}

func testService(t *testing.T) *service {
	t.Helper()
	s, err := newService(context.Background(), func(k string) string { return testEnv[k] })
	if err != nil {
		t.Fatal(err)
	}
	s.meters = nil // no meter joins a room in the tests
	return s
}

func post(s *service, passcode, body string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(http.MethodPost, "/api/token", strings.NewReader(body))
	if passcode != "" {
		r.Header.Set("Authorization", "Bearer "+passcode)
	}
	w := httptest.NewRecorder()
	s.handleToken(w, r)
	return w
}

func claimsOf(t *testing.T, token string) map[string]any {
	t.Helper()
	b, err := base64.RawURLEncoding.DecodeString(strings.Split(token, ".")[1])
	if err != nil {
		t.Fatal(err)
	}
	var c map[string]any
	_ = json.Unmarshal(b, &c)
	return c
}

func TestTokenForTheRoomWithCameraAndMicrophone(t *testing.T) {
	s := testService(t)
	w := post(s, testEnv["CALL_PASSCODE"], `{"room":"Tutor-1","name":"Ada"}`)
	if w.Code != 200 || w.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("status %d", w.Code)
	}
	var got struct{ Token, Seat string }
	_ = json.Unmarshal(w.Body.Bytes(), &got)
	c := claimsOf(t, got.Token)
	if c["room"] != "tutor-1" || c["name"] != "Ada" || !identityRE.MatchString(c["sub"].(string)) {
		t.Fatalf("claims %v", c)
	}
	grants := c["grants"].(map[string]any)
	if src, _ := json.Marshal(grants["sources"]); string(src) != `["camera","microphone"]` || grants["message"] != false {
		t.Fatalf("grants %v", grants)
	}
	if id, ok := s.identityOf("tutor-1", got.Seat); !ok || id != c["sub"] {
		t.Fatal("seat does not bring back the identity")
	}
}

func TestSeatKeepsTheIdentityInItsRoomOnly(t *testing.T) {
	s := testService(t)
	var first struct{ Token, Seat string }
	_ = json.Unmarshal(post(s, testEnv["CALL_PASSCODE"], `{"room":"tutor","name":"Ada"}`).Body.Bytes(), &first)
	var again struct{ Token string }
	_ = json.Unmarshal(post(s, testEnv["CALL_PASSCODE"], `{"room":"tutor","name":"Ada","seat":"`+first.Seat+`"}`).Body.Bytes(), &again)
	if claimsOf(t, again.Token)["sub"] != claimsOf(t, first.Token)["sub"] {
		t.Fatal("a seat gave another identity")
	}
	if w := post(s, testEnv["CALL_PASSCODE"], `{"room":"other","name":"Ada","seat":"`+first.Seat+`"}`); w.Code != 403 {
		t.Fatalf("seat in another room: %d", w.Code)
	}
	if w := post(s, testEnv["CALL_PASSCODE"], `{"room":"tutor","name":"Ada","seat":"user-0123456789abcdef.forged"}`); w.Code != 403 {
		t.Fatalf("forged seat: %d", w.Code)
	}
}

func TestWrongPasscodeAndBadInput(t *testing.T) {
	s := testService(t)
	if w := post(s, "", `{"room":"tutor","name":"Ada"}`); w.Code != 401 {
		t.Fatalf("no passcode: %d", w.Code)
	}
	if w := post(s, "wrong passcode!!", `{"room":"tutor","name":"Ada"}`); w.Code != 401 {
		t.Fatalf("wrong passcode: %d", w.Code)
	}
	for _, body := range []string{`{"room":"../x","name":"Ada"}`, `{"room":"tutor","name":"  "}`, `{"room":"tutor","name":"` + strings.Repeat("a", 41) + `"}`, `not json`} {
		if w := post(s, testEnv["CALL_PASSCODE"], body); w.Code != 400 {
			t.Fatalf("%s: %d", body, w.Code)
		}
	}
}

func TestWebSocketNeedsThePasscode(t *testing.T) {
	s := testService(t)
	r := httptest.NewRequest(http.MethodGet, "/ws?room=tutor", nil)
	w := httptest.NewRecorder()
	s.handleWS(w, r)
	if w.Code != 401 {
		t.Fatalf("status %d", w.Code)
	}
}

func TestSettingsAreChecked(t *testing.T) {
	for _, env := range []map[string]string{
		{"CALL_PASSCODE": "correct horse battery"},
		{"PURPLEUME_API_SECRET": testEnv["PURPLEUME_API_SECRET"], "CALL_PASSCODE": "short"},
		{"PURPLEUME_API_SECRET": testEnv["PURPLEUME_API_SECRET"], "CALL_PASSCODE": "correct horse battery", "SPEAKING_KBPS": "loud"},
	} {
		if _, err := newService(context.Background(), func(k string) string { return env[k] }); err == nil {
			t.Fatalf("accepted %v", env)
		}
	}
}

func TestMessageShape(t *testing.T) {
	if got := string(message(nil)); got != `{"speaking":[]}` {
		t.Fatal(got)
	}
	if got := string(message([]string{"user-1"})); got != `{"speaking":["user-1"]}` {
		t.Fatal(got)
	}
}
