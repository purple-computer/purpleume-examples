package main

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
)

const passcode = "correct-horse-battery"

// A secret of the right shape for the fake REST API below; it signs nothing.
const fakeSecret = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

// fakeAPI stands in for api.purpleume.com and records the requests the
// server sends through the SDK.
type fakeAPI struct {
	requests []string
}

func (f *fakeAPI) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	body, _ := io.ReadAll(r.Body)
	f.requests = append(f.requests, strings.TrimSpace(r.Method+" "+r.URL.RequestURI()+" "+string(body)))
	w.Header().Set("Content-Type", "application/json")
	switch {
	case r.URL.Path == "/v1/moderation/settings":
		io.WriteString(w, `{"enabled":true,"mode":"auto","actions":{},"failMode":"closed","allowTokenOverride":false,"allowRemoteProcessing":true,"allowDistillation":false}`)
	case r.URL.Path == "/v1/moderation/incidents":
		io.WriteString(w, `{"data":[{"id":"inc_1","createdAt":"2026-12-01T00:00:00Z","region":"global","room":{"name":"lobby"},"participant":{"identity":"alice"},"track":{"source":"camera"},"category":"violence","score":0.91,"action":"blur"}],"nextCursor":null}`)
	case strings.HasSuffix(r.URL.Path, "/participants/gone"):
		w.Header().Set("X-Request-Id", "req_01JCM4T8Z2Q0V7N3K5R9XB6DYE")
		w.WriteHeader(http.StatusNotFound)
		io.WriteString(w, `{"error":{"code":"not_found","message":"Not found.","requestId":"req_01JCM4T8Z2Q0V7N3K5R9XB6DYE"}}`)
	case strings.Contains(r.URL.Path, "/participants/"):
		w.WriteHeader(http.StatusNoContent)
	default:
		w.WriteHeader(http.StatusNotFound)
	}
}

func newTestServer(t *testing.T, pass string, withClient bool) (*fakeAPI, http.Handler) {
	t.Helper()
	api := &fakeAPI{}
	ts := httptest.NewServer(api)
	t.Cleanup(ts.Close)
	s := &server{passcode: pass, log: slog.New(slog.NewTextHandler(io.Discard, nil))}
	if withClient {
		c, err := purpleume.NewClient(fakeSecret, purpleume.WithBaseURL(ts.URL), purpleume.WithMaxRetries(0))
		if err != nil {
			t.Fatal(err)
		}
		s.client = c
	}
	return api, s.routes()
}

func do(h http.Handler, method, target, auth, body string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, target, strings.NewReader(body))
	if auth != "" {
		r.Header.Set("Authorization", auth)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func TestHealthzAnswersWithoutThePasscode(t *testing.T) {
	_, h := newTestServer(t, "", false)
	if w := do(h, "GET", "/healthz", "", ""); w.Code != 200 {
		t.Fatalf("status %d", w.Code)
	}
}

func TestEveryOtherRouteNeedsThePasscode(t *testing.T) {
	api, h := newTestServer(t, passcode, true)
	for _, route := range [][2]string{{"GET", "/moderation/settings"}, {"PATCH", "/moderation/settings"}, {"GET", "/moderation/incidents"}, {"DELETE", "/rooms/r/participants/p"}} {
		for _, auth := range []string{"", "Bearer wrong-passcode-here", passcode, "Bearer "} {
			w := do(h, route[0], route[1], auth, `{"enabled":true}`)
			if w.Code != 401 || w.Header().Get("WWW-Authenticate") != "Bearer" {
				t.Errorf("%v with %q: status %d", route, auth, w.Code)
			}
		}
	}
	if len(api.requests) != 0 {
		t.Errorf("purpleUMe was called: %v", api.requests)
	}
}

func TestMissingSettingsAreA500ThatSaysWhatToDo(t *testing.T) {
	_, h := newTestServer(t, "short", true)
	if w := do(h, "GET", "/moderation/settings", "Bearer short", ""); w.Code != 500 || !strings.Contains(w.Body.String(), "ADMIN_PASSCODE") {
		t.Errorf("short passcode: %d %s", w.Code, w.Body)
	}
	_, h = newTestServer(t, passcode, false)
	if w := do(h, "GET", "/moderation/settings", "Bearer "+passcode, ""); w.Code != 500 || !strings.Contains(w.Body.String(), "PURPLEUME_API_SECRET") {
		t.Errorf("no secret: %d %s", w.Code, w.Body)
	}
}

func TestReadsAndChangesTheSettings(t *testing.T) {
	api, h := newTestServer(t, passcode, true)
	if w := do(h, "GET", "/moderation/settings", "Bearer "+passcode, ""); w.Code != 200 || !strings.Contains(w.Body.String(), `"failMode":"closed"`) {
		t.Fatalf("GET: %d %s", w.Code, w.Body)
	}
	if w := do(h, "PATCH", "/moderation/settings", "Bearer "+passcode, `{"failMode":"closed","actions":{"sexual":"block"}}`); w.Code != 200 {
		t.Fatalf("PATCH: %d %s", w.Code, w.Body)
	}
	want := `PATCH /v1/moderation/settings {"actions":{"sexual":"block"},"failMode":"closed"}`
	if api.requests[1] != want {
		t.Errorf("sent %q, want %q", api.requests[1], want)
	}
}

func TestRefusesSettingsItDoesNotKnowWithoutCallingPurpleUMe(t *testing.T) {
	api, h := newTestServer(t, passcode, true)
	for _, body := range []string{`{"thresholds":{"sexual":0.1}}`, `{`, `{"allowDistillation":true}`} {
		if w := do(h, "PATCH", "/moderation/settings", "Bearer "+passcode, body); w.Code != 400 {
			t.Errorf("%s: status %d", body, w.Code)
		}
	}
	if len(api.requests) != 0 {
		t.Errorf("purpleUMe was called: %v", api.requests)
	}
}

func TestListsIncidentsWithTheFilters(t *testing.T) {
	api, h := newTestServer(t, passcode, true)
	w := do(h, "GET", "/moderation/incidents?room=lobby&since=2026-12-01T00:00:00Z&limit=10&cursor=abc", "Bearer "+passcode, "")
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"id":"inc_1"`) || !strings.Contains(w.Body.String(), `"nextCursor":null`) {
		t.Fatalf("%d %s", w.Code, w.Body)
	}
	got := api.requests[0]
	for _, part := range []string{"room=lobby", "since=2026-12-01T00%3A00%3A00Z", "limit=10", "cursor=abc"} {
		if !strings.Contains(got, part) {
			t.Errorf("request %q lacks %s", got, part)
		}
	}
	if w := do(h, "GET", "/moderation/incidents?room=no%20spaces", "Bearer "+passcode, ""); w.Code != 400 {
		t.Errorf("bad room: %d", w.Code)
	}
}

func TestRemovesAndRemovesWithBan(t *testing.T) {
	api, h := newTestServer(t, passcode, true)
	if w := do(h, "DELETE", "/rooms/lobby/participants/alice", "Bearer "+passcode, ""); w.Code != 204 {
		t.Fatalf("remove: %d %s", w.Code, w.Body)
	}
	if w := do(h, "DELETE", "/rooms/lobby/participants/bob?ban=true", "Bearer "+passcode, ""); w.Code != 204 {
		t.Fatalf("ban: %d %s", w.Code, w.Body)
	}
	if api.requests[0] != "DELETE /v1/rooms/lobby/participants/alice" || api.requests[1] != "DELETE /v1/rooms/lobby/participants/bob?ban=true" {
		t.Errorf("sent %q", api.requests)
	}
}

func TestPassesOnPurpleUMesError(t *testing.T) {
	_, h := newTestServer(t, passcode, true)
	w := do(h, "DELETE", "/rooms/lobby/participants/gone", "Bearer "+passcode, "")
	if w.Code != 404 || !strings.Contains(w.Body.String(), `"error":"not_found"`) || !strings.Contains(w.Body.String(), "req_01JCM4T8Z2Q0V7N3K5R9XB6DYE") {
		t.Errorf("%d %s", w.Code, w.Body)
	}
}
