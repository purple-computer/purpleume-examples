package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
)

// A well-formed API key secret from the SDK's test vectors. It belongs to no project.
const testSecret = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
const testPasscode = "correct horse battery"

type call struct {
	method, path, query, auth, body string
}

// fakeAPI stands in for the purpleUMe REST API and records the calls.
type fakeAPI struct {
	mu    sync.Mutex
	calls []call
}

func (f *fakeAPI) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	body, _ := io.ReadAll(r.Body)
	f.mu.Lock()
	f.calls = append(f.calls, call{r.Method, r.URL.Path, r.URL.RawQuery, r.Header.Get("Authorization"), string(body)})
	f.mu.Unlock()
	w.Header().Set("Content-Type", "application/json")
	switch r.Method + " " + r.URL.Path {
	case "GET /v1/rooms":
		io.WriteString(w, `{"data":[{"name":"standup","region":"global","sid":"rm_1","createdAt":"2026-12-09T09:00:00Z","participantCount":2,"moderated":true}],"nextCursor":null}`)
	case "GET /v1/rooms/standup":
		io.WriteString(w, `{"name":"standup","region":"global","sid":"rm_1","createdAt":"2026-12-09T09:00:00Z","participantCount":2,"moderated":true}`)
	case "GET /v1/rooms/standup/participants":
		io.WriteString(w, `{"data":[{"sid":"pa_1","identity":"aiko","name":"Aiko","joinedAt":"2026-12-09T09:00:01Z","tracks":[{"sid":"tr_1","kind":"audio","source":"microphone","muted":false}]}],"nextCursor":null}`)
	case "GET /v1/rooms/empty", "DELETE /v1/rooms/empty":
		w.WriteHeader(http.StatusNotFound)
		io.WriteString(w, `{"error":{"code":"not_found","message":"The room is not open."}}`)
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}

func (f *fakeAPI) last() call {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.calls[len(f.calls)-1]
}

func newTestServer(t *testing.T) (*httptest.Server, *fakeAPI) {
	t.Helper()
	api := &fakeAPI{}
	upstream := httptest.NewServer(api)
	t.Cleanup(upstream.Close)
	client, err := purpleume.NewClient(testSecret, purpleume.WithBaseURL(upstream.URL), purpleume.WithMaxRetries(0))
	if err != nil {
		t.Fatal(err)
	}
	s := &server{client: client, minter: purpleume.NewTokenMinter(testSecret), passcode: testPasscode, limiter: newFailureLimiter()}
	ts := httptest.NewServer(s.routes())
	t.Cleanup(ts.Close)
	return ts, api
}

func do(t *testing.T, ts *httptest.Server, method, path, passcode, body string) (*http.Response, map[string]any) {
	t.Helper()
	req, _ := http.NewRequest(method, ts.URL+path, strings.NewReader(body))
	if passcode != "" {
		req.Header.Set("Authorization", "Bearer "+passcode)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var out map[string]any
	_ = json.NewDecoder(res.Body).Decode(&out)
	return res, out
}

func TestHealthzAndPageNeedNoPasscode(t *testing.T) {
	ts, _ := newTestServer(t)
	if res, _ := do(t, ts, "GET", "/healthz", "", ""); res.StatusCode != 200 {
		t.Fatalf("healthz: %d", res.StatusCode)
	}
	res, err := http.Get(ts.URL + "/")
	if err != nil || res.StatusCode != 200 || !strings.HasPrefix(res.Header.Get("Content-Type"), "text/html") {
		t.Fatalf("page: %v %v", err, res)
	}
}

func TestEveryAPIRouteNeedsThePasscode(t *testing.T) {
	ts, api := newTestServer(t)
	routes := [][2]string{
		{"GET", "/api/rooms"}, {"GET", "/api/rooms/standup"}, {"DELETE", "/api/rooms/standup"},
		{"DELETE", "/api/rooms/standup/participants/aiko"}, {"POST", "/api/rooms/standup/participants/aiko/mute"},
		{"POST", "/api/rooms/standup/messages"}, {"POST", "/api/tokens"},
	}
	for _, r := range routes {
		for _, pass := range []string{"", "wrong passcode!"} {
			// 401, or 429 once this address has failed too often.
			if res, _ := do(t, ts, r[0], r[1], pass, "{}"); res.StatusCode != http.StatusUnauthorized && res.StatusCode != http.StatusTooManyRequests {
				t.Errorf("%s %s with %q: %d", r[0], r[1], pass, res.StatusCode)
			}
		}
	}
	if len(api.calls) != 0 {
		t.Fatalf("purpleUMe was called without the passcode: %v", api.calls)
	}
}

func TestTooManyWrongPasscodesBlockTheAddress(t *testing.T) {
	ts, _ := newTestServer(t)
	for i := 0; i < maxFailures; i++ {
		do(t, ts, "GET", "/api/rooms", "nope", "")
	}
	if res, _ := do(t, ts, "GET", "/api/rooms", testPasscode, ""); res.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("after %d failures: %d", maxFailures, res.StatusCode)
	}
}

func TestListAndGetRooms(t *testing.T) {
	ts, api := newTestServer(t)
	res, out := do(t, ts, "GET", "/api/rooms", testPasscode, "")
	rooms, _ := out["rooms"].([]any)
	if res.StatusCode != 200 || len(rooms) != 1 || rooms[0].(map[string]any)["name"] != "standup" {
		t.Fatalf("list: %d %v", res.StatusCode, out)
	}
	if api.last().auth != "Bearer "+testSecret {
		t.Fatalf("the API key secret was not sent as a Bearer token")
	}
	res, out = do(t, ts, "GET", "/api/rooms/standup", testPasscode, "")
	people, _ := out["participants"].([]any)
	if res.StatusCode != 200 || len(people) != 1 || people[0].(map[string]any)["identity"] != "aiko" {
		t.Fatalf("get: %d %v", res.StatusCode, out)
	}
}

func TestARoomThatIsNotOpenIsReportedAsNotFound(t *testing.T) {
	ts, _ := newTestServer(t)
	for _, method := range []string{"GET", "DELETE"} {
		res, out := do(t, ts, method, "/api/rooms/empty", testPasscode, "")
		if res.StatusCode != 404 || out["error"] != "not_found" {
			t.Fatalf("%s: %d %v", method, res.StatusCode, out)
		}
	}
}

func TestCloseRemoveBanMuteAndMessage(t *testing.T) {
	ts, api := newTestServer(t)
	cases := []struct {
		method, path, body string
		want               call
	}{
		{"DELETE", "/api/rooms/standup", "", call{method: "DELETE", path: "/v1/rooms/standup"}},
		{"DELETE", "/api/rooms/standup/participants/aiko", "", call{method: "DELETE", path: "/v1/rooms/standup/participants/aiko"}},
		{"DELETE", "/api/rooms/standup/participants/aiko?ban=true", "", call{method: "DELETE", path: "/v1/rooms/standup/participants/aiko", query: "ban=true"}},
		{"POST", "/api/rooms/standup/participants/aiko/mute", `{"muted":true,"sources":["microphone"]}`, call{method: "POST", path: "/v1/rooms/standup/participants/aiko/mute", body: `{"muted":true,"sources":["microphone"]}`}},
		{"POST", "/api/rooms/standup/messages", `{"payload":"Five minutes left","topic":"announcements"}`, call{method: "POST", path: "/v1/rooms/standup/messages", body: `{"payload":"Five minutes left","topic":"announcements"}`}},
	}
	for _, c := range cases {
		res, out := do(t, ts, c.method, c.path, testPasscode, c.body)
		if res.StatusCode != http.StatusNoContent {
			t.Fatalf("%s %s: %d %v", c.method, c.path, res.StatusCode, out)
		}
		got := api.last()
		got.auth = ""
		got.body = strings.TrimSpace(got.body)
		if got != c.want {
			t.Errorf("%s %s called %+v, want %+v", c.method, c.path, got, c.want)
		}
	}
}

func TestBadInputIsRefusedBeforeCallingPurpleUMe(t *testing.T) {
	ts, api := newTestServer(t)
	for _, c := range [][3]string{
		{"POST", "/api/rooms/standup/messages", `{"payload":""}`},
		{"POST", "/api/rooms/standup/participants/aiko/mute", `not json`},
		{"GET", "/api/rooms/has%20space", ""},
		{"POST", "/api/tokens", `{"room":"standup","identity":""}`},
	} {
		if res, out := do(t, ts, c[0], c[1], testPasscode, c[2]); res.StatusCode != 400 {
			t.Errorf("%s %s: %d %v", c[0], c[1], res.StatusCode, out)
		}
	}
	if len(api.calls) != 0 {
		t.Fatalf("purpleUMe was called: %v", api.calls)
	}
}

func TestTokensWatchOnlyByDefault(t *testing.T) {
	ts, api := newTestServer(t)
	for _, publish := range []bool{false, true} {
		body, _ := json.Marshal(map[string]any{"room": "standup", "identity": "operator-1", "publish": publish})
		res, out := do(t, ts, "POST", "/api/tokens", testPasscode, string(body))
		if res.StatusCode != 200 {
			t.Fatalf("token: %d %v", res.StatusCode, out)
		}
		decoded, err := purpleume.DecodeToken(out["token"].(string))
		if err != nil {
			t.Fatal(err)
		}
		c := decoded.Claims
		if c.Room != "standup" || c.Identity != "operator-1" || c.Region != "global" {
			t.Fatalf("claims: %+v", c)
		}
		if *c.Grants.Publish != publish || !*c.Grants.Subscribe || *c.Grants.Message {
			t.Fatalf("grants with publish=%v: %+v", publish, c.Grants)
		}
		if ttl := time.Duration(c.ExpiresAt-c.IssuedAt) * time.Second; ttl != tokenTTL {
			t.Fatalf("ttl %v", ttl)
		}
	}
	// Signed locally: no call to purpleUMe.
	if len(api.calls) != 0 {
		t.Fatalf("purpleUMe was called: %v", api.calls)
	}
}

func TestWithoutSettingsOnlyHealthzWorks(t *testing.T) {
	for _, c := range [][2]string{{"", testPasscode}, {testSecret, "short"}} {
		h, err := newHandler(c[0], c[1])
		if err == nil || h != nil {
			t.Fatalf("newHandler(%q, %q) accepted", c[0], c[1])
		}
		ts := httptest.NewServer(misconfigured(err))
		if res, _ := do(t, ts, "GET", "/healthz", "", ""); res.StatusCode != 200 {
			t.Fatalf("healthz: %d", res.StatusCode)
		}
		if res, out := do(t, ts, "GET", "/api/rooms", testPasscode, ""); res.StatusCode != 500 || !strings.Contains(out["error"].(string), "Set ") {
			t.Fatalf("api: %d %v", res.StatusCode, out)
		}
		ts.Close()
	}
}
