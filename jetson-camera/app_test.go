package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
)

// A well-formed secret of no real project: tokens are signed locally and
// nothing is sent to purpleUMe.
const testSecret = "pum_sk_01JABCDEFGHJKMNPQRSTVWXYZ0_abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ"

func testApp() *app {
	cfg := config{apiSecret: testSecret, deviceKey: "jetson-key-0123456789", viewerPasscode: "viewer-passcode", room: "loading-dock"}
	return newApp(cfg, purpleume.NewTokenMinter(testSecret))
}

func do(a *app, path, auth, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest("POST", path, strings.NewReader(body))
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

func TestDeviceTokenPublishesTheCameraAndSendsMessages(t *testing.T) {
	rec := do(testApp(), "/api/device-token", "Bearer jetson-key-0123456789", "")
	if rec.Code != 200 {
		t.Fatalf("status %d %s", rec.Code, rec.Body)
	}
	c := claims(t, rec.Body.String())
	if c.Room != "loading-dock" || c.Identity != cameraIdentity {
		t.Errorf("room %q identity %q", c.Room, c.Identity)
	}
	g := c.Grants
	if g == nil || !*g.Publish || *g.Subscribe || !*g.Message || !slices.Equal(g.Sources, []purpleume.TrackSource{purpleume.SourceCamera}) {
		t.Errorf("grants %+v", g)
	}
	if ttl := c.ExpiresAt - c.IssuedAt; ttl != 3600 {
		t.Errorf("ttl %d s", ttl)
	}
}

func TestDeviceTokenNeedsTheKey(t *testing.T) {
	for _, auth := range []string{"", "Bearer ", "Bearer jetson-key-012345678", "Bearer viewer-passcode"} {
		if rec := do(testApp(), "/api/device-token", auth, ""); rec.Code != http.StatusUnauthorized {
			t.Errorf("%q: status %d", auth, rec.Code)
		}
	}
}

func TestViewerToken(t *testing.T) {
	a := testApp()
	if rec := do(a, "/api/viewer-token", "", `{"passcode":"wrong-passcode"}`); rec.Code != http.StatusForbidden {
		t.Errorf("wrong passcode: status %d", rec.Code)
	}
	rec := do(a, "/api/viewer-token", "", `{"passcode":"viewer-passcode","name":"Night shift"}`)
	if rec.Code != 200 {
		t.Fatalf("status %d %s", rec.Code, rec.Body)
	}
	var out struct{ Token, Camera string }
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	c := claims(t, out.Token)
	if c.Room != "loading-dock" || !strings.HasPrefix(c.Identity, "viewer-") || c.Name != "Night shift" || out.Camera != cameraIdentity {
		t.Errorf("room %q identity %q name %q camera %q", c.Room, c.Identity, c.Name, out.Camera)
	}
	if c.Grants == nil || *c.Grants.Publish || *c.Grants.Message {
		t.Errorf("a viewer must not publish or send messages: %+v", c.Grants)
	}
}

func TestNotConfigured(t *testing.T) {
	a := newApp(config{room: "jetson"}, purpleume.NewTokenMinter(""))
	if rec := do(a, "/api/device-token", "Bearer x", ""); rec.Code != 500 {
		t.Errorf("status %d", rec.Code)
	}
	rec := httptest.NewRecorder()
	a.routes().ServeHTTP(rec, httptest.NewRequest("GET", "/healthz", nil))
	if rec.Code != 200 {
		t.Errorf("healthz: status %d", rec.Code)
	}
}
