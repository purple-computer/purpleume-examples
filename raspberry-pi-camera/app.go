package main

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
)

//go:embed index.html
var indexPage []byte

// deviceName is the name of one Pi: it becomes its room (cam-<name>) and its
// identity in the room (pi-<name>).
var deviceName = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,30}$`)

type config struct {
	apiSecret      string
	webhookSecret  string
	viewerPasscode string
	devices        map[string]string // name -> device key
	roomPrefix     string
}

// parseDeviceKeys reads DEVICE_KEYS: "porch:<key>,garden:<key>". Every Pi has
// a key of its own, so a stolen Pi is cut off by removing its entry.
func parseDeviceKeys(s string) (map[string]string, error) {
	out := map[string]string{}
	for item := range strings.SplitSeq(s, ",") {
		item = strings.TrimSpace(item)
		if item == "" {
			continue
		}
		name, key, ok := strings.Cut(item, ":")
		if !ok || !deviceName.MatchString(name) {
			return nil, fmt.Errorf("DEVICE_KEYS: %q is not <name>:<key> with a name of lowercase letters, digits and dashes", item)
		}
		if len(key) < 16 {
			return nil, fmt.Errorf("DEVICE_KEYS: the key of %s is shorter than 16 characters", name)
		}
		if _, dup := out[name]; dup {
			return nil, fmt.Errorf("DEVICE_KEYS: %s appears twice", name)
		}
		out[name] = key
	}
	return out, nil
}

// presence is what the webhooks said last about one Pi.
type presence struct {
	Online bool      `json:"online"`
	Since  time.Time `json:"since,omitzero"`
	Reason string    `json:"reason,omitempty"` // why it left: timeout, left, kicked, ...
}

type app struct {
	cfg    config
	minter *purpleume.TokenMinter
	now    func() time.Time

	mu       sync.Mutex
	presence map[string]presence
	seen     map[string]time.Time // webhook event ids already handled
}

func newApp(cfg config, minter *purpleume.TokenMinter) *app {
	return &app{cfg: cfg, minter: minter, now: time.Now, presence: map[string]presence{}, seen: map[string]time.Time{}}
}

func (a *app) ready() bool {
	return a.cfg.apiSecret != "" && len(a.cfg.viewerPasscode) >= 12 && len(a.cfg.devices) > 0
}

func (a *app) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		_, _ = w.Write([]byte("ok\n"))
	})
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache")
		_, _ = w.Write(indexPage)
	})
	mux.HandleFunc("POST /api/device-token", a.deviceToken)
	mux.HandleFunc("POST /api/devices", a.listDevices)
	mux.HandleFunc("POST /api/viewer-token", a.viewerToken)
	mux.Handle("POST /webhooks/purpleume", a.webhooks())
	return mux
}

// deviceToken answers a Pi that sends its device key as a bearer token. The
// token lets it publish its camera into its own room and nothing else: no
// sound, no receiving, no messages. WHIP checks the token only when a stream
// starts, and the Pi asks for a new one before every start, so ten minutes
// are enough.
func (a *app) deviceToken(w http.ResponseWriter, r *http.Request) {
	if !a.ready() {
		jsonError(w, http.StatusInternalServerError, "the server is not configured (see the log)")
		return
	}
	name, ok := a.deviceFor(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "))
	if !ok {
		jsonError(w, http.StatusUnauthorized, "unknown device key")
		return
	}
	token, err := a.minter.Mint(purpleume.TokenOptions{
		Room:     a.cfg.roomPrefix + name,
		Identity: "pi-" + name,
		Name:     name,
		TTL:      10 * time.Minute,
		Grants: &purpleume.Grants{
			Publish:   new(true),
			Subscribe: new(false),
			Sources:   []purpleume.TrackSource{purpleume.SourceCamera},
			Message:   new(false),
		},
	})
	if err != nil {
		jsonError(w, http.StatusInternalServerError, err.Error())
		return
	}
	// Plain text, so that the shell script on the Pi needs no JSON parser.
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write([]byte(token))
}

// deviceFor finds the Pi a key belongs to. Every key is compared, in constant
// time, so the answer time does not tell how much of a key was right.
func (a *app) deviceFor(key string) (string, bool) {
	found := ""
	for name, k := range a.cfg.devices {
		if subtle.ConstantTimeCompare([]byte(key), []byte(k)) == 1 {
			found = name
		}
	}
	return found, found != ""
}

func (a *app) passcodeOK(p string) bool {
	return subtle.ConstantTimeCompare([]byte(p), []byte(a.cfg.viewerPasscode)) == 1
}

type viewerRequest struct {
	Passcode string `json:"passcode"`
	Device   string `json:"device"`
}

func (a *app) readViewer(w http.ResponseWriter, r *http.Request) (viewerRequest, bool) {
	var req viewerRequest
	if !a.ready() {
		jsonError(w, http.StatusInternalServerError, "the server is not configured (see the log)")
		return req, false
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil {
		jsonError(w, http.StatusBadRequest, "send JSON")
		return req, false
	}
	if !a.passcodeOK(req.Passcode) {
		jsonError(w, http.StatusForbidden, "wrong passcode")
		return req, false
	}
	return req, true
}

type deviceView struct {
	Name string `json:"name"`
	presence
}

// listDevices lists the configured Pis and whether each is streaming.
func (a *app) listDevices(w http.ResponseWriter, r *http.Request) {
	if _, ok := a.readViewer(w, r); !ok {
		return
	}
	a.mu.Lock()
	list := make([]deviceView, 0, len(a.cfg.devices))
	for name := range a.cfg.devices {
		list = append(list, deviceView{Name: name, presence: a.presence[name]})
	}
	a.mu.Unlock()
	slices.SortFunc(list, func(x, y deviceView) int { return strings.Compare(x.Name, y.Name) })
	writeJSON(w, map[string]any{"devices": list, "webhooks": a.cfg.webhookSecret != ""})
}

// viewerToken gives a viewer a token for one camera's room that can watch
// but not publish or send messages.
func (a *app) viewerToken(w http.ResponseWriter, r *http.Request) {
	req, ok := a.readViewer(w, r)
	if !ok {
		return
	}
	if _, known := a.cfg.devices[req.Device]; !known {
		jsonError(w, http.StatusNotFound, "unknown camera")
		return
	}
	token, err := a.minter.Mint(purpleume.TokenOptions{
		Room:     a.cfg.roomPrefix + req.Device,
		Identity: "viewer-" + randomID(),
		Name:     "viewer",
		TTL:      time.Hour,
		Grants:   &purpleume.Grants{Publish: new(false), Message: new(false)},
	})
	if err != nil {
		jsonError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, map[string]string{"token": token, "camera": "pi-" + req.Device})
}

// webhooks checks the signature on the raw body (WebhookHandler does), handles
// each event once and records when a Pi joins and leaves its room.
func (a *app) webhooks() http.Handler {
	if a.cfg.webhookSecret == "" {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			jsonError(w, http.StatusInternalServerError, "set PURPLEUME_WEBHOOK_SECRET")
		})
	}
	return purpleume.WebhookHandler(a.cfg.webhookSecret, func(_ context.Context, ev *purpleume.Event) error {
		a.handleEvent(ev)
		return nil
	}, nil)
}

func (a *app) handleEvent(ev *purpleume.Event) {
	if ev.Type != purpleume.EventParticipantJoined && ev.Type != purpleume.EventParticipantLeft {
		return
	}
	d, err := ev.ParticipantData()
	if err != nil {
		return
	}
	name, isPi := strings.CutPrefix(d.Participant.Identity, "pi-")
	if !isPi || d.Room.Name != a.cfg.roomPrefix+name {
		return
	}
	if _, known := a.cfg.devices[name]; !known {
		return
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if _, dup := a.seen[ev.ID]; dup {
		return
	}
	now := a.now()
	a.seen[ev.ID] = now
	for id, at := range a.seen { // deliveries are retried for a day at most
		if now.Sub(at) > 48*time.Hour {
			delete(a.seen, id)
		}
	}
	at := ev.CreatedTime()
	if prev := a.presence[name]; at.Before(prev.Since) {
		return // an older event that arrived late
	}
	if ev.Type == purpleume.EventParticipantJoined {
		a.presence[name] = presence{Online: true, Since: at}
	} else {
		a.presence[name] = presence{Online: false, Since: at, Reason: d.Reason}
	}
}

func randomID() string {
	b := make([]byte, 6)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(v)
}

func jsonError(w http.ResponseWriter, status int, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": msg})
}
