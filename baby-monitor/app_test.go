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
	cfg := config{apiSecret: testSecret, deviceKey: "nursery-key-0123456789", parentPasscode: "parent-passcode", room: "nursery-smith"}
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

func TestDeviceTokenPublishesCameraAndMicrophone(t *testing.T) {
	rec := do(testApp(), "/api/device-token", "Bearer nursery-key-0123456789", "")
	if rec.Code != 200 {
		t.Fatalf("status %d %s", rec.Code, rec.Body)
	}
	c := claims(t, rec.Body.String())
	if c.Room != "nursery-smith" || c.Identity != cameraIdentity {
		t.Errorf("room %q identity %q", c.Room, c.Identity)
	}
	g := c.Grants
	want := []purpleume.TrackSource{purpleume.SourceCamera, purpleume.SourceMicrophone}
	if g == nil || !*g.Publish || *g.Subscribe || *g.Message || !slices.Equal(g.Sources, want) {
		t.Errorf("grants %+v", g)
	}
	if ttl := c.ExpiresAt - c.IssuedAt; ttl != 600 {
		t.Errorf("ttl %d s", ttl)
	}
}

func TestDeviceTokenNeedsTheKey(t *testing.T) {
	for _, auth := range []string{"", "Bearer ", "Bearer nursery-key-012345678", "Bearer parent-passcode", "nursery-key-0123456789x"} {
		if rec := do(testApp(), "/api/device-token", auth, ""); rec.Code != http.StatusUnauthorized {
			t.Errorf("%q: status %d", auth, rec.Code)
		}
	}
}

func TestParentToken(t *testing.T) {
	a := testApp()
	for _, body := range []string{`{"passcode":"wrong-passcode"}`, `{}`} {
		if rec := do(a, "/api/parent-token", "", body); rec.Code != http.StatusForbidden {
			t.Errorf("%s: status %d", body, rec.Code)
		}
	}
	if rec := do(a, "/api/parent-token", "", `not json`); rec.Code != http.StatusBadRequest {
		t.Errorf("not JSON: status %d", rec.Code)
	}
	rec := do(a, "/api/parent-token", "", `{"passcode":"parent-passcode","name":"Mum"}`)
	if rec.Code != 200 {
		t.Fatalf("status %d %s", rec.Code, rec.Body)
	}
	var out struct{ Token, Camera string }
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	c := claims(t, out.Token)
	if c.Room != "nursery-smith" || !strings.HasPrefix(c.Identity, "parent-") || c.Name != "Mum" || out.Camera != cameraIdentity {
		t.Errorf("room %q identity %q name %q camera %q", c.Room, c.Identity, c.Name, out.Camera)
	}
	if c.Grants == nil || *c.Grants.Publish || *c.Grants.Message {
		t.Errorf("a parent watches and listens only: %+v", c.Grants)
	}
	// Two parents get two identities, so that one does not replace the other.
	rec2 := do(a, "/api/parent-token", "", `{"passcode":"parent-passcode","name":"`+strings.Repeat("x", 41)+`"}`)
	var out2 struct{ Token string }
	_ = json.Unmarshal(rec2.Body.Bytes(), &out2)
	c2 := claims(t, out2.Token)
	if c2.Identity == c.Identity || c2.Name != "Parent" {
		t.Errorf("identity %q name %q", c2.Identity, c2.Name)
	}
}

func TestNotConfigured(t *testing.T) {
	for _, cfg := range []config{
		{deviceKey: "nursery-key-0123456789", parentPasscode: "parent-passcode", room: "nursery"},
		{apiSecret: testSecret, deviceKey: "short", parentPasscode: "parent-passcode", room: "nursery"},
		{apiSecret: testSecret, deviceKey: "nursery-key-0123456789", parentPasscode: "short", room: "nursery"},
		{apiSecret: testSecret, deviceKey: "nursery-key-0123456789", parentPasscode: "parent-passcode", room: "no spaces"},
	} {
		a := newApp(cfg, purpleume.NewTokenMinter(cfg.apiSecret))
		if rec := do(a, "/api/device-token", "Bearer "+cfg.deviceKey, ""); rec.Code != 500 {
			t.Errorf("%+v: status %d", cfg, rec.Code)
		}
	}
	req := httptest.NewRequest("GET", "/healthz", nil)
	rec := httptest.NewRecorder()
	newApp(config{}, purpleume.NewTokenMinter("")).routes().ServeHTTP(rec, req)
	if rec.Code != 200 {
		t.Errorf("healthz: status %d", rec.Code)
	}
}

func TestServesThePageAndTheSoundModule(t *testing.T) {
	for path, typ := range map[string]string{"/": "text/html", "/sound.mjs": "text/javascript"} {
		rec := httptest.NewRecorder()
		testApp().routes().ServeHTTP(rec, httptest.NewRequest("GET", path, nil))
		if rec.Code != 200 || !strings.HasPrefix(rec.Header().Get("Content-Type"), typ) {
			t.Errorf("%s: status %d, %s", path, rec.Code, rec.Header().Get("Content-Type"))
		}
	}
}
