package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
)

// A secret of the right shape for the fake REST API below; it signs nothing.
const fakeSecret = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

var t0 = time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)

// fakeEvents stands in for GET /v1/events: the events created at or after
// since, oldest first, two to a page, with a cursor to the next page.
type fakeEvents struct {
	mu     sync.Mutex
	events []purpleume.Event
	asked  []string // the query of each request
}

func (f *fakeEvents) add(id string, typ purpleume.EventType, created time.Time) purpleume.Event {
	f.mu.Lock()
	defer f.mu.Unlock()
	ev := purpleume.Event{ID: id, Type: typ, Created: created.Unix(), Project: "prj_1", APIVersion: "2026-11-15",
		Data: json.RawMessage(`{"room":{"name":"standup"},"participant":{"identity":"alice"}}`)}
	f.events = append(f.events, ev)
	return ev
}

func (f *fakeEvents) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if r.URL.Path != "/v1/events" {
		http.NotFound(w, r)
		return
	}
	q := r.URL.Query()
	f.asked = append(f.asked, r.URL.RawQuery)
	var since time.Time
	if s := q.Get("since"); s != "" {
		since, _ = time.Parse(time.RFC3339Nano, s)
	}
	var match []purpleume.Event
	for _, ev := range f.events {
		if ev.Created >= since.Unix() {
			match = append(match, ev)
		}
	}
	start := 0
	if c := q.Get("cursor"); c != "" {
		fmt.Sscanf(c, "pos-%d", &start)
	}
	end := min(start+2, len(match))
	page := map[string]any{"data": match[start:end], "nextCursor": nil}
	if end < len(match) {
		page["nextCursor"] = fmt.Sprintf("pos-%d", end)
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(page)
}

type handled struct {
	mu  sync.Mutex
	ids []string
}

func (h *handled) handle(_ context.Context, ev *purpleume.Event, source string) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.ids = append(h.ids, source+":"+ev.ID)
	return nil
}

func newCatchUp(t *testing.T, api http.Handler, statePath string, h *handled, now time.Time) *catchUp {
	t.Helper()
	ts := httptest.NewServer(api)
	t.Cleanup(ts.Close)
	client, err := purpleume.NewClient(fakeSecret, purpleume.WithBaseURL(ts.URL), purpleume.WithMaxRetries(0))
	if err != nil {
		t.Fatal(err)
	}
	st, err := openStore(statePath)
	if err != nil {
		t.Fatal(err)
	}
	return &catchUp{events: client.Events, store: st, handle: h.handle, lookback: 10 * time.Minute, firstRun: 24 * time.Hour, now: func() time.Time { return now }}
}

func TestFirstRunReadsTheLastDayFollowingTheCursor(t *testing.T) {
	api := &fakeEvents{}
	api.add("evt_old", purpleume.EventRoomStarted, t0.Add(-25*time.Hour))
	api.add("evt_1", purpleume.EventRoomStarted, t0.Add(-3*time.Minute))
	api.add("evt_2", purpleume.EventParticipantJoined, t0.Add(-2*time.Minute))
	api.add("evt_3", purpleume.EventParticipantLeft, t0.Add(-1*time.Minute))
	h := &handled{}
	c := newCatchUp(t, api, filepath.Join(t.TempDir(), "state.json"), h, t0)

	r, err := c.run(context.Background(), time.Time{})
	if err != nil {
		t.Fatal(err)
	}
	if r.Pages != 2 || r.Listed != 3 || r.Handled != 3 {
		t.Errorf("result %+v", r)
	}
	if strings.Join(h.ids, " ") != "catch-up:evt_1 catch-up:evt_2 catch-up:evt_3" {
		t.Errorf("handled %v", h.ids)
	}
	if !strings.Contains(api.asked[0], "since=2026-12-07T12%3A00%3A00Z") || strings.Contains(api.asked[0], "cursor") {
		t.Errorf("first request %q", api.asked[0])
	}
	if !strings.Contains(api.asked[1], "cursor=pos-2") {
		t.Errorf("second request %q", api.asked[1])
	}
}

func TestTheNextRunContinuesWhereTheLastStopped(t *testing.T) {
	api := &fakeEvents{}
	api.add("evt_1", purpleume.EventParticipantJoined, t0.Add(-2*time.Minute))
	api.add("evt_2", purpleume.EventParticipantLeft, t0.Add(-1*time.Minute))
	path := filepath.Join(t.TempDir(), "state.json")
	h := &handled{}
	if _, err := newCatchUp(t, api, path, h, t0).run(context.Background(), time.Time{}); err != nil {
		t.Fatal(err)
	}

	// A new process, with the saved state: it asks from the look-back before
	// the newest event it read, and handles nothing twice.
	api.add("evt_3", purpleume.EventParticipantJoined, t0.Add(30*time.Second))
	api.asked = nil
	c := newCatchUp(t, api, path, h, t0.Add(time.Minute))
	r, err := c.run(context.Background(), time.Time{})
	if err != nil {
		t.Fatal(err)
	}
	if r.Listed != 3 || r.Handled != 1 {
		t.Errorf("result %+v", r)
	}
	want := t0.Add(-time.Minute - 10*time.Minute).Format(time.RFC3339)
	if !strings.Contains(api.asked[0], "since="+strings.ReplaceAll(want, ":", "%3A")) {
		t.Errorf("asked %q, want since %s", api.asked[0], want)
	}
	if got := strings.Join(h.ids, " "); got != "catch-up:evt_1 catch-up:evt_2 catch-up:evt_3" {
		t.Errorf("handled %s", got)
	}
}

func TestAWebhookEventDoesNotHideOneMissedBeforeIt(t *testing.T) {
	api := &fakeEvents{}
	api.add("evt_1", purpleume.EventRoomStarted, t0.Add(-30*time.Minute))
	path := filepath.Join(t.TempDir(), "state.json")
	h := &handled{}
	c := newCatchUp(t, api, path, h, t0.Add(-29*time.Minute))
	if _, err := c.run(context.Background(), time.Time{}); err != nil {
		t.Fatal(err)
	}
	// evt_2 was missed (the receiver was down); evt_3 came by webhook.
	api.add("evt_2", purpleume.EventParticipantJoined, t0.Add(-20*time.Minute))
	ev3 := api.add("evt_3", purpleume.EventParticipantLeft, t0)
	if _, err := c.store.handleOnce(context.Background(), &ev3, func(ctx context.Context, ev *purpleume.Event) error { return h.handle(ctx, ev, "webhook") }); err != nil {
		t.Fatal(err)
	}
	c.now = func() time.Time { return t0.Add(time.Minute) }
	r, err := c.run(context.Background(), time.Time{})
	if err != nil {
		t.Fatal(err)
	}
	if r.Handled != 1 {
		t.Errorf("result %+v", r)
	}
	if got := strings.Join(h.ids, " "); got != "catch-up:evt_1 webhook:evt_3 catch-up:evt_2" {
		t.Errorf("handled %s", got)
	}
}

func TestAFailedEventIsTriedAgainNextTime(t *testing.T) {
	api := &fakeEvents{}
	api.add("evt_1", purpleume.EventParticipantJoined, t0.Add(-2*time.Minute))
	api.add("evt_2", purpleume.EventParticipantLeft, t0.Add(-1*time.Minute))
	path := filepath.Join(t.TempDir(), "state.json")
	h := &handled{}
	c := newCatchUp(t, api, path, h, t0)
	c.handle = func(ctx context.Context, ev *purpleume.Event, source string) error {
		if ev.ID == "evt_2" {
			return errors.New("database is down")
		}
		return h.handle(ctx, ev, source)
	}
	if _, err := c.run(context.Background(), time.Time{}); err == nil {
		t.Fatal("no error")
	}
	c = newCatchUp(t, api, path, h, t0)
	r, err := c.run(context.Background(), time.Time{})
	if err != nil {
		t.Fatal(err)
	}
	if r.Handled != 1 || strings.Join(h.ids, " ") != "catch-up:evt_1 catch-up:evt_2" {
		t.Errorf("result %+v, handled %v", r, h.ids)
	}
}

func TestOldIdsAreForgotten(t *testing.T) {
	st, _ := openStore(filepath.Join(t.TempDir(), "state.json"))
	for i, created := range []int64{100, 200, 300} {
		ev := purpleume.Event{ID: fmt.Sprint("evt_", i), Created: created}
		st.handleOnce(context.Background(), &ev, func(context.Context, *purpleume.Event) error { return nil })
	}
	st.forget(200)
	if st.seenCount() != 2 {
		t.Errorf("remembered %d", st.seenCount())
	}
}

func TestTheWebhookRouteHandlesEachEventOnce(t *testing.T) {
	const secret = "whsec_test"
	h := &handled{}
	c := newCatchUp(t, &fakeEvents{}, filepath.Join(t.TempDir(), "state.json"), h, t0)
	mux := routes(c, secret)
	body := []byte(`{"id":"evt_9","type":"participant.joined","created":1796731200,"region":"global","project":"prj_1","apiVersion":"2026-11-15","data":{"room":{"name":"standup"},"participant":{"identity":"alice"}}}`)

	send := func(signature string) int {
		r := httptest.NewRequest("POST", "/webhooks/purpleume", strings.NewReader(string(body)))
		r.Header.Set(purpleume.SignatureHeader, signature)
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w.Code
	}
	good := purpleume.SignWebhook(time.Now(), body, secret)
	if code := send(good); code != 204 {
		t.Errorf("first delivery: %d", code)
	}
	if code := send(good); code != 204 {
		t.Errorf("repeated delivery: %d", code)
	}
	if code := send(purpleume.SignWebhook(time.Now(), body, "whsec_other")); code != 400 {
		t.Errorf("bad signature: %d", code)
	}
	if strings.Join(h.ids, " ") != "webhook:evt_9" {
		t.Errorf("handled %v", h.ids)
	}
	if c.store.caughtUp() != 0 {
		t.Error("a webhook moved the catch-up's position")
	}
}

func TestStatusAndHealthz(t *testing.T) {
	c := newCatchUp(t, &fakeEvents{}, filepath.Join(t.TempDir(), "state.json"), &handled{}, t0)
	mux := routes(c, "")
	for _, path := range []string{"/healthz", "/status"} {
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != 200 {
			t.Errorf("%s: %d", path, w.Code)
		}
	}
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest("POST", "/webhooks/purpleume", strings.NewReader("{}")))
	if w.Code != 404 && w.Code != 405 {
		t.Errorf("webhook route without a secret: %d", w.Code)
	}
}
