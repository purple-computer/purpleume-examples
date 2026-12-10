package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
)

// A well-formed secret of no real project: tokens are signed locally and
// nothing is sent to purpleUMe.
const testSecret = "pum_sk_01JABCDEFGHJKMNPQRSTVWXYZ0_abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ"

const key = "Bearer feeder-key-0123456789"

func testApp() (*app, *time.Time) {
	cfg := config{apiSecret: testSecret, deviceKey: "feeder-key-0123456789", viewerPasscode: "viewer-passcode", room: "feeder"}
	a := newApp(cfg, purpleume.NewTokenMinter(testSecret))
	now := time.Date(2026, 5, 1, 6, 0, 0, 0, time.UTC)
	a.now = func() time.Time { return now }
	return a, &now
}

func do(a *app, method, path, auth, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if auth != "" {
		req.Header.Set("Authorization", auth)
	}
	rec := httptest.NewRecorder()
	a.routes().ServeHTTP(rec, req)
	return rec
}

func claims(t *testing.T, token string) purpleume.Claims {
	t.Helper()
	d, err := purpleume.DecodeToken(token)
	if err != nil {
		t.Fatal(err)
	}
	return d.Claims
}

func stream(t *testing.T, a *app) bool {
	t.Helper()
	rec := do(a, "GET", "/api/device/state", key, "")
	if rec.Code != 200 {
		t.Fatalf("state: status %d", rec.Code)
	}
	var out struct{ Stream bool }
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return out.Stream
}

func TestAVisitorWakesTheCamera(t *testing.T) {
	a, now := testApp()
	if stream(t, a) {
		t.Fatal("nobody asked yet")
	}
	if rec := do(a, "POST", "/api/watch", "", `{"passcode":"wrong-passcode"}`); rec.Code != http.StatusForbidden {
		t.Fatalf("wrong passcode: status %d", rec.Code)
	}
	if stream(t, a) {
		t.Fatal("a wrong passcode must not wake the camera")
	}
	rec := do(a, "POST", "/api/watch", "", `{"passcode":"viewer-passcode"}`)
	if rec.Code != 200 {
		t.Fatalf("status %d %s", rec.Code, rec.Body)
	}
	if !stream(t, a) {
		t.Fatal("the camera should come online")
	}
	if stream(t, a) {
		t.Fatal("one visitor request should bring the camera once")
	}
	do(a, "POST", "/api/watch", "", `{"passcode":"viewer-passcode"}`)
	*now = now.Add(wakeFor + time.Second)
	if stream(t, a) {
		t.Fatal("the request should have run out")
	}

	var out struct{ Token, Camera string }
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	c := claims(t, out.Token)
	if c.Room != "feeder" || !strings.HasPrefix(c.Identity, "visitor-") || out.Camera != cameraIdentity {
		t.Errorf("room %q identity %q camera %q", c.Room, c.Identity, out.Camera)
	}
	if c.Grants == nil || *c.Grants.Publish || *c.Grants.Message {
		t.Errorf("a visitor watches only: %+v", c.Grants)
	}
}

func TestDeviceToken(t *testing.T) {
	a, _ := testApp()
	rec := do(a, "POST", "/api/device-token", key, "")
	if rec.Code != 200 {
		t.Fatalf("status %d %s", rec.Code, rec.Body)
	}
	c := claims(t, rec.Body.String())
	if c.Room != "feeder" || c.Identity != cameraIdentity {
		t.Errorf("room %q identity %q", c.Room, c.Identity)
	}
	g := c.Grants
	if g == nil || !*g.Publish || *g.Subscribe || *g.Message || !slices.Equal(g.Sources, []purpleume.TrackSource{purpleume.SourceCamera}) {
		t.Errorf("grants %+v", g)
	}
}

func TestDeviceRoutesNeedTheKey(t *testing.T) {
	a, _ := testApp()
	for _, auth := range []string{"", "Bearer ", "Bearer feeder-key-012345678", "Bearer viewer-passcode"} {
		if rec := do(a, "POST", "/api/device-token", auth, ""); rec.Code != http.StatusUnauthorized {
			t.Errorf("token %q: status %d", auth, rec.Code)
		}
		if rec := do(a, "GET", "/api/device/state", auth, ""); rec.Code != http.StatusUnauthorized {
			t.Errorf("state %q: status %d", auth, rec.Code)
		}
	}
}

func TestNotConfigured(t *testing.T) {
	a := newApp(config{room: "feeder"}, purpleume.NewTokenMinter(""))
	if rec := do(a, "GET", "/api/device/state", "Bearer x", ""); rec.Code != 500 {
		t.Errorf("status %d", rec.Code)
	}
	if rec := do(a, "GET", "/healthz", "", ""); rec.Code != 200 {
		t.Errorf("healthz: status %d", rec.Code)
	}
}
