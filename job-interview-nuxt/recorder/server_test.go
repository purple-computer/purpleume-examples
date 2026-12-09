package main

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

const secret = "recorder secret for tests"

type fakeRecording struct {
	mu      sync.Mutex
	rooms   []string
	release chan struct{}
	reports []string
}

func testServer(t *testing.T, cfg config) (*server, *fakeRecording, *httptest.Server) {
	t.Helper()
	fake := &fakeRecording{release: make(chan struct{})}
	s := newServer(context.Background(), cfg, func(ctx context.Context, room, dir string) ([]string, error) {
		fake.mu.Lock()
		fake.rooms = append(fake.rooms, room+" "+dir)
		fake.mu.Unlock()
		<-fake.release
		return []string{"000100-candidate-x-camera-video.mkv"}, errors.New("left early")
	})
	s.report = func(room string, files []string, err error) {
		fake.mu.Lock()
		fake.reports = append(fake.reports, room+" "+strings.Join(files, ",")+" "+err.Error())
		fake.mu.Unlock()
	}
	ts := httptest.NewServer(s.routes())
	t.Cleanup(ts.Close)
	return s, fake, ts
}

func post(t *testing.T, url, auth, body string) int {
	t.Helper()
	req, _ := http.NewRequest(http.MethodPost, url+"/record", strings.NewReader(body))
	if auth != "" {
		req.Header.Set("Authorization", auth)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	return res.StatusCode
}

var good = config{apiSecret: "pum_sk_test", recorderSecret: secret, dir: "recordings", idle: time.Second}

func TestHealthz(t *testing.T) {
	_, _, ts := testServer(t, config{})
	res, err := http.Get(ts.URL + "/healthz")
	if err != nil || res.StatusCode != 200 {
		t.Fatalf("healthz: %v %v", res, err)
	}
}

func TestRecordNeedsTheSecretAndARoomName(t *testing.T) {
	_, fake, ts := testServer(t, good)
	if got := post(t, ts.URL, "", `{"room":"interview-0123456789"}`); got != 401 {
		t.Fatalf("no secret: %d", got)
	}
	if got := post(t, ts.URL, "Bearer wrong secret for tests", `{"room":"interview-0123456789"}`); got != 401 {
		t.Fatalf("wrong secret: %d", got)
	}
	for _, body := range []string{`{"room":"../etc"}`, `{"room":"other-0123456789"}`, `not json`} {
		if got := post(t, ts.URL, "Bearer "+secret, body); got != 400 {
			t.Fatalf("%s: %d", body, got)
		}
	}
	if len(fake.rooms) != 0 {
		t.Fatalf("recorded: %v", fake.rooms)
	}
}

func TestRecordOncePerRoomAndReport(t *testing.T) {
	s, fake, ts := testServer(t, good)
	if got := post(t, ts.URL, "Bearer "+secret, `{"room":"interview-0123456789"}`); got != 202 {
		t.Fatalf("start: %d", got)
	}
	if got := post(t, ts.URL, "Bearer "+secret, `{"room":"interview-0123456789"}`); got != 409 {
		t.Fatalf("second start: %d", got)
	}
	close(fake.release)
	s.wait()
	if len(fake.rooms) != 1 || !strings.HasPrefix(fake.rooms[0], "interview-0123456789 recordings") {
		t.Fatalf("rooms: %v", fake.rooms)
	}
	want := "interview-0123456789 000100-candidate-x-camera-video.mkv left early"
	if len(fake.reports) != 1 || fake.reports[0] != want {
		t.Fatalf("reports: %v", fake.reports)
	}
	// Done: the same room may be recorded again.
	fake.release = make(chan struct{})
	close(fake.release)
	if got := post(t, ts.URL, "Bearer "+secret, `{"room":"interview-0123456789"}`); got != 202 {
		t.Fatalf("again: %d", got)
	}
	s.wait()
}

func TestNotConfigured(t *testing.T) {
	_, _, ts := testServer(t, config{})
	if got := post(t, ts.URL, "Bearer "+secret, `{"room":"interview-0123456789"}`); got != 503 {
		t.Fatalf("unconfigured: %d", got)
	}
}
