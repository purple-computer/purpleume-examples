package main

import (
	"encoding/json"
	"io"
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

func testApp(t *testing.T) *app {
	t.Helper()
	devices, err := parseDeviceKeys("porch:porch-key-0123456789,garden:garden-key-0123456789")
	if err != nil {
		t.Fatal(err)
	}
	cfg := config{apiSecret: testSecret, webhookSecret: "whsec_test", viewerPasscode: "viewer-passcode", devices: devices, roomPrefix: "cam-"}
	return newApp(cfg, purpleume.NewTokenMinter(testSecret))
}

func do(t *testing.T, a *app, method, path, auth, body string) *httptest.ResponseRecorder {
	t.Helper()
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

func TestParseDeviceKeys(t *testing.T) {
	for _, bad := range []string{"porch", "Porch:0123456789abcdef", "porch:short", "a:0123456789abcdef,a:0123456789abcdeg"} {
		if _, err := parseDeviceKeys(bad); err == nil {
			t.Errorf("%q: want an error", bad)
		}
	}
	got, err := parseDeviceKeys(" porch:0123456789abcdef , ")
	if err != nil || got["porch"] != "0123456789abcdef" || len(got) != 1 {
		t.Fatalf("got %v, %v", got, err)
	}
}

func TestDeviceTokenPublishesOnlyItsCamera(t *testing.T) {
	a := testApp(t)
	rec := do(t, a, "POST", "/api/device-token", "Bearer garden-key-0123456789", "")
	if rec.Code != 200 || !strings.HasPrefix(rec.Header().Get("Content-Type"), "text/plain") {
		t.Fatalf("status %d %s", rec.Code, rec.Body)
	}
	c := claims(t, rec.Body.String())
	if c.Room != "cam-garden" || c.Identity != "pi-garden" || c.Region != "global" {
		t.Errorf("room %q identity %q region %q", c.Room, c.Identity, c.Region)
	}
	g := c.Grants
	if g == nil || !*g.Publish || *g.Subscribe || *g.Message || !slices.Equal(g.Sources, []purpleume.TrackSource{purpleume.SourceCamera}) {
		t.Errorf("grants %+v", g)
	}
	if ttl := c.ExpiresAt - c.IssuedAt; ttl != 600 {
		t.Errorf("ttl %d s", ttl)
	}
}

func TestDeviceTokenNeedsAKnownKey(t *testing.T) {
	a := testApp(t)
	for _, auth := range []string{"", "Bearer ", "Bearer porch-key-012345678", "Bearer viewer-passcode"} {
		if rec := do(t, a, "POST", "/api/device-token", auth, ""); rec.Code != http.StatusUnauthorized {
			t.Errorf("%q: status %d", auth, rec.Code)
		}
	}
}

func TestViewerToken(t *testing.T) {
	a := testApp(t)
	if rec := do(t, a, "POST", "/api/viewer-token", "", `{"passcode":"wrong-passcode","device":"porch"}`); rec.Code != http.StatusForbidden {
		t.Errorf("wrong passcode: status %d", rec.Code)
	}
	if rec := do(t, a, "POST", "/api/viewer-token", "", `{"passcode":"viewer-passcode","device":"attic"}`); rec.Code != http.StatusNotFound {
		t.Errorf("unknown camera: status %d", rec.Code)
	}
	rec := do(t, a, "POST", "/api/viewer-token", "", `{"passcode":"viewer-passcode","device":"porch"}`)
	if rec.Code != 200 {
		t.Fatalf("status %d %s", rec.Code, rec.Body)
	}
	var out struct{ Token, Camera string }
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	c := claims(t, out.Token)
	if c.Room != "cam-porch" || !strings.HasPrefix(c.Identity, "viewer-") || out.Camera != "pi-porch" {
		t.Errorf("room %q identity %q camera %q", c.Room, c.Identity, out.Camera)
	}
	if c.Grants == nil || *c.Grants.Publish || *c.Grants.Message {
		t.Errorf("a viewer must not publish or send messages: %+v", c.Grants)
	}
}

func TestNotConfigured(t *testing.T) {
	a := newApp(config{roomPrefix: "cam-"}, purpleume.NewTokenMinter(""))
	if rec := do(t, a, "POST", "/api/device-token", "Bearer x", ""); rec.Code != 500 {
		t.Errorf("status %d", rec.Code)
	}
	if rec := do(t, a, "GET", "/healthz", "", ""); rec.Code != 200 {
		t.Errorf("healthz: status %d", rec.Code)
	}
}

// deliver posts a webhook signed like purpleUMe signs it.
func deliver(t *testing.T, a *app, secret string, ev map[string]any) int {
	t.Helper()
	body, _ := json.Marshal(ev)
	req := httptest.NewRequest("POST", "/webhooks/purpleume", strings.NewReader(string(body)))
	req.Header.Set(purpleume.SignatureHeader, purpleume.SignWebhook(time.Now(), body, secret))
	rec := httptest.NewRecorder()
	a.routes().ServeHTTP(rec, req)
	return rec.Code
}

func participantEvent(id, typ, room, identity, reason string, created int64) map[string]any {
	data := map[string]any{"room": map[string]any{"name": room}, "participant": map[string]any{"identity": identity}}
	if reason != "" {
		data["reason"] = reason
	}
	return map[string]any{"id": id, "type": typ, "created": created, "project": "prj_test", "apiVersion": "2026-01-01", "data": data}
}

func devicesOf(t *testing.T, a *app) map[string]presence {
	t.Helper()
	rec := do(t, a, "POST", "/api/devices", "", `{"passcode":"viewer-passcode"}`)
	if rec.Code != 200 {
		t.Fatalf("status %d", rec.Code)
	}
	var out struct{ Devices []deviceView }
	body, _ := io.ReadAll(rec.Body)
	_ = json.Unmarshal(body, &out)
	m := map[string]presence{}
	for _, d := range out.Devices {
		m[d.Name] = d.presence
	}
	return m
}

func TestWebhooksTrackPresence(t *testing.T) {
	a := testApp(t)
	t0 := time.Now().Unix()
	if code := deliver(t, a, "whsec_other", participantEvent("evt_1", "participant.joined", "cam-porch", "pi-porch", "", t0)); code != 400 {
		t.Errorf("wrong signature: status %d", code)
	}
	if devicesOf(t, a)["porch"].Online {
		t.Fatal("a delivery with a wrong signature changed the state")
	}
	if code := deliver(t, a, "whsec_test", participantEvent("evt_1", "participant.joined", "cam-porch", "pi-porch", "", t0)); code != 204 {
		t.Errorf("status %d", code)
	}
	// A viewer joining, or a Pi in another camera's room, changes nothing.
	deliver(t, a, "whsec_test", participantEvent("evt_2", "participant.joined", "cam-garden", "viewer-1", "", t0))
	deliver(t, a, "whsec_test", participantEvent("evt_3", "participant.joined", "cam-porch", "pi-garden", "", t0))
	got := devicesOf(t, a)
	if !got["porch"].Online || got["garden"].Online {
		t.Fatalf("got %+v", got)
	}
	deliver(t, a, "whsec_test", participantEvent("evt_4", "participant.left", "cam-porch", "pi-porch", "timeout", t0+60))
	// A retry of the join and a late join older than the leave do not bring it back.
	deliver(t, a, "whsec_test", participantEvent("evt_1", "participant.joined", "cam-porch", "pi-porch", "", t0))
	deliver(t, a, "whsec_test", participantEvent("evt_5", "participant.joined", "cam-porch", "pi-porch", "", t0+30))
	if p := devicesOf(t, a)["porch"]; p.Online || p.Reason != "timeout" {
		t.Fatalf("got %+v", p)
	}
}
