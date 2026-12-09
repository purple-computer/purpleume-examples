package main

import (
	"context"
	"encoding/base64"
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

const (
	adminPass = "admin-passcode-123"
	roomPass  = "room-passcode-123"
)

// fakeAPI stands in for the purpleUMe REST API and records the calls.
type fakeAPI struct {
	mu    sync.Mutex
	calls []string
	auth  string
}

func (f *fakeAPI) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	f.calls = append(f.calls, r.Method+" "+r.URL.Path)
	f.auth = r.Header.Get("Authorization")
	f.mu.Unlock()
	w.Header().Set("Content-Type", "application/json")
	switch r.Method + " " + r.URL.Path {
	case "GET /v1/rooms":
		io.WriteString(w, `{"data":[{"name":"maths-101","region":"global","sid":"rm_1","createdAt":"2026-12-09T09:00:00Z","participantCount":2,"moderated":false},{"name":"elsewhere","region":"global","sid":"rm_2","createdAt":"2026-12-09T09:00:00Z","participantCount":1,"moderated":false}],"nextCursor":null}`)
	case "DELETE /v1/rooms/empty-room":
		w.WriteHeader(http.StatusNotFound)
		io.WriteString(w, `{"error":{"code":"not_found","message":"The room is not open."}}`)
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}

func (f *fakeAPI) seen() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.calls...)
}

var t0 = time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)

func newTestServer(t *testing.T) (*server, *httptest.Server, *fakeAPI, *time.Time) {
	t.Helper()
	api := &fakeAPI{}
	upstream := httptest.NewServer(api)
	t.Cleanup(upstream.Close)
	s, err := newServer(testSecret, adminPass, roomPass, purpleume.WithBaseURL(upstream.URL), purpleume.WithMaxRetries(0))
	if err != nil {
		t.Fatal(err)
	}
	now := t0
	s.now = func() time.Time { return now }
	ts := httptest.NewServer(s.routes())
	t.Cleanup(ts.Close)
	return s, ts, api, &now
}

func do(t *testing.T, ts *httptest.Server, method, path, passcode string, body any) (int, map[string]any) {
	t.Helper()
	var r io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		r = strings.NewReader(string(b))
	}
	req, _ := http.NewRequest(method, ts.URL+path, r)
	if passcode != "" {
		req.Header.Set("Authorization", "Bearer "+passcode)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	out := map[string]any{}
	_ = json.NewDecoder(res.Body).Decode(&out)
	return res.StatusCode, out
}

func addSession(t *testing.T, ts *httptest.Server, room string, start, end time.Time) int {
	t.Helper()
	status, _ := do(t, ts, "POST", "/api/sessions", adminPass, map[string]any{"room": room, "startsAt": start, "endsAt": end})
	return status
}

func token(t *testing.T, ts *httptest.Server, room string) (int, map[string]any) {
	t.Helper()
	return do(t, ts, "POST", "/api/token", "", map[string]string{"room": room, "name": "Aiko Tanaka", "passcode": roomPass})
}

func claims(t *testing.T, jwt string) map[string]any {
	t.Helper()
	part, err := base64.RawURLEncoding.DecodeString(strings.Split(jwt, ".")[1])
	if err != nil {
		t.Fatal(err)
	}
	out := map[string]any{}
	_ = json.Unmarshal(part, &out)
	return out
}

func TestHealthzAndPagesWithoutPasscode(t *testing.T) {
	_, ts, _, _ := newTestServer(t)
	for _, path := range []string{"/healthz", "/", "/join"} {
		res, err := http.Get(ts.URL + path)
		if err != nil || res.StatusCode != 200 {
			t.Fatalf("GET %s: %v %v", path, res.StatusCode, err)
		}
	}
}

func TestMisconfiguredStillAnswersHealthz(t *testing.T) {
	_, err := newServer("", adminPass, roomPass)
	if err == nil {
		t.Fatal("no error without the secret")
	}
	if _, err := newServer(testSecret, "short", roomPass); err == nil {
		t.Fatal("no error with a short passcode")
	}
	ts := httptest.NewServer(misconfigured(err))
	defer ts.Close()
	if status, _ := do(t, ts, "GET", "/healthz", "", nil); status != 200 {
		t.Fatalf("healthz: %d", status)
	}
	if status, body := do(t, ts, "GET", "/api/sessions", "", nil); status != 500 || !strings.Contains(body["error"].(string), "PURPLEUME_API_SECRET") {
		t.Fatalf("got %d %v", status, body)
	}
}

func TestStaffRoutesNeedThePasscode(t *testing.T) {
	_, ts, api, _ := newTestServer(t)
	if status, _ := do(t, ts, "GET", "/api/sessions", "", nil); status != 401 {
		t.Fatalf("no passcode: %d", status)
	}
	if status, _ := do(t, ts, "DELETE", "/api/rooms/maths-101", roomPass, nil); status != 401 {
		t.Fatalf("room passcode on a staff route: %d", status)
	}
	if len(api.seen()) != 0 {
		t.Fatalf("calls made: %v", api.seen())
	}
}

func TestLockoutAfterTenWrongPasscodes(t *testing.T) {
	_, ts, _, _ := newTestServer(t)
	for range 10 {
		do(t, ts, "GET", "/api/sessions", "wrong-passcode", nil)
	}
	if status, _ := do(t, ts, "GET", "/api/sessions", adminPass, nil); status != 429 {
		t.Fatalf("after 10 wrong passcodes: %d", status)
	}
}

func TestScheduleChecksTheNameAndTimes(t *testing.T) {
	_, ts, api, _ := newTestServer(t)
	cases := map[string][2]any{
		"Bad Name":  {t0, t0.Add(time.Hour)},
		"ok-room":   {t0, t0},                     // ends when it starts
		"long-room": {t0, t0.Add(13 * time.Hour)}, // too long
		"past-room": {t0.Add(-2 * time.Hour), t0.Add(-time.Hour)},
	}
	for room, times := range cases {
		if status := addSession(t, ts, room, times[0].(time.Time), times[1].(time.Time)); status != 400 {
			t.Errorf("%s: %d", room, status)
		}
	}
	if status := addSession(t, ts, "maths-101", t0, t0.Add(time.Hour)); status != 201 {
		t.Fatalf("schedule: %d", status)
	}
	if status := addSession(t, ts, "maths-101", t0, t0.Add(time.Hour)); status != 400 {
		t.Fatalf("the same name twice: %d", status)
	}
	if len(api.seen()) != 0 {
		t.Fatalf("scheduling called purpleUMe: %v", api.seen())
	}
}

func TestListJoinsTheScheduleWithLiveRooms(t *testing.T) {
	_, ts, api, _ := newTestServer(t)
	addSession(t, ts, "maths-101", t0.Add(-10*time.Minute), t0.Add(time.Hour))
	addSession(t, ts, "open-now", t0.Add(3*time.Minute), t0.Add(time.Hour))
	addSession(t, ts, "later-on", t0.Add(time.Hour), t0.Add(2*time.Hour))
	status, body := do(t, ts, "GET", "/api/sessions", adminPass, nil)
	if status != 200 {
		t.Fatalf("list: %d %v", status, body)
	}
	got := map[string]string{}
	for _, row := range body["sessions"].([]any) {
		r := row.(map[string]any)
		got[r["room"].(string)] = r["state"].(string)
		if r["room"] == "maths-101" && r["participantCount"].(float64) != 2 {
			t.Errorf("participantCount: %v", r["participantCount"])
		}
	}
	want := map[string]string{"maths-101": "live", "open-now": "open", "later-on": "scheduled"}
	for room, state := range want {
		if got[room] != state {
			t.Errorf("%s: %q, want %q", room, got[room], state)
		}
	}
	other := body["unscheduled"].([]any)
	if len(other) != 1 || other[0].(map[string]any)["name"] != "elsewhere" {
		t.Errorf("unscheduled: %v", other)
	}
	if api.auth != "Bearer "+testSecret {
		t.Errorf("the API key is not the Bearer token")
	}
}

func TestTokenOnlyForAnOpenScheduledRoom(t *testing.T) {
	_, ts, _, now := newTestServer(t)
	addSession(t, ts, "maths-101", t0.Add(10*time.Minute), t0.Add(14*time.Minute))
	if status, _ := token(t, ts, "not-scheduled"); status != 403 {
		t.Fatalf("unscheduled room: %d", status)
	}
	if status, _ := token(t, ts, "maths-101"); status != 403 {
		t.Fatalf("too early: %d", status)
	}
	*now = t0.Add(6 * time.Minute) // 4 minutes before the start: open
	status, body := token(t, ts, "maths-101")
	if status != 200 {
		t.Fatalf("open: %d %v", status, body)
	}
	c := claims(t, body["token"].(string))
	if c["room"] != "maths-101" || c["sub"] != "aiko-tanaka" {
		t.Errorf("claims: %v", c)
	}
	// The session ends in 8 minutes, so the token lasts 8 minutes, not 10.
	if ttl := c["exp"].(float64) - c["iat"].(float64); ttl != 480 {
		t.Errorf("ttl: %v", ttl)
	}
	if status, _ := do(t, ts, "POST", "/api/token", "", map[string]string{"room": "maths-101", "name": "Aiko", "passcode": "wrong"}); status != 401 {
		t.Errorf("wrong passcode: %d", status)
	}
	*now = t0.Add(14 * time.Minute)
	if status, _ := token(t, ts, "maths-101"); status != 403 {
		t.Fatalf("after the end: %d", status)
	}
}

func TestCloseEndsTheRoomAndStopsTokens(t *testing.T) {
	_, ts, api, _ := newTestServer(t)
	addSession(t, ts, "maths-101", t0, t0.Add(time.Hour))
	if status, _ := do(t, ts, "DELETE", "/api/rooms/maths-101", adminPass, nil); status != 204 {
		t.Fatalf("close: %d", status)
	}
	if calls := api.seen(); calls[len(calls)-1] != "DELETE /v1/rooms/maths-101" {
		t.Fatalf("calls: %v", calls)
	}
	if status, _ := token(t, ts, "maths-101"); status != 403 {
		t.Fatalf("token after close: %d", status)
	}
	if status, body := do(t, ts, "DELETE", "/api/rooms/empty-room", adminPass, nil); status != 404 || body["error"] != "not_found" {
		t.Fatalf("closing an empty room: %d %v", status, body)
	}
}

func TestSweepClosesEndedSessionsOnce(t *testing.T) {
	s, ts, api, now := newTestServer(t)
	addSession(t, ts, "maths-101", t0, t0.Add(30*time.Minute))
	addSession(t, ts, "empty-room", t0, t0.Add(30*time.Minute))
	addSession(t, ts, "later-on", t0, t0.Add(2*time.Hour))
	s.closeEnded(context.Background())
	if len(api.seen()) != 0 {
		t.Fatalf("closed before the end: %v", api.seen())
	}
	*now = t0.Add(31 * time.Minute)
	s.closeEnded(context.Background())
	s.closeEnded(context.Background()) // nothing left to close
	got := strings.Join(api.seen(), ",")
	if got != "DELETE /v1/rooms/empty-room,DELETE /v1/rooms/maths-101" && got != "DELETE /v1/rooms/maths-101,DELETE /v1/rooms/empty-room" {
		t.Fatalf("calls: %s", got)
	}
	for _, ss := range s.schedule.all() {
		if (ss.ClosedAt != nil) != (ss.Room != "later-on") {
			t.Errorf("%s closed: %v", ss.Room, ss.ClosedAt)
		}
	}
}
