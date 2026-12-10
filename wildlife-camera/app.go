package main

import (
	"crypto/rand"
	"crypto/subtle"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
)

//go:embed index.html
var indexPage []byte

// cameraIdentity is the camera's identity in the room; the page plays only its video.
const cameraIdentity = "wildlife-camera"

// wakeFor is how long a visitor's request waits for the camera to ask: long
// enough for a camera that asks every few seconds. The first "yes" uses the
// request up, so a camera that has left again stays offline until the next
// visitor. Once it is in the room, it stays for as long as somebody watches.
const wakeFor = 90 * time.Second

type config struct {
	apiSecret      string
	deviceKey      string
	viewerPasscode string
	room           string
}

type app struct {
	cfg    config
	minter *purpleume.TokenMinter
	now    func() time.Time

	mu          sync.Mutex
	wantedUntil time.Time
}

func newApp(cfg config, minter *purpleume.TokenMinter) *app {
	return &app{cfg: cfg, minter: minter, now: time.Now}
}

// check says what is missing from the settings.
func (a *app) check() error {
	switch {
	case a.cfg.apiSecret == "":
		return errors.New("set PURPLEUME_API_SECRET")
	case len(a.cfg.deviceKey) < 16:
		return errors.New("set DEVICE_KEY (16 characters or more)")
	case len(a.cfg.viewerPasscode) < 12:
		return errors.New("set VIEWER_PASSCODE (12 characters or more)")
	case !purpleume.ValidRoom(a.cfg.room):
		return errors.New("CAMERA_ROOM is not a valid room name")
	}
	return nil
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
	mux.HandleFunc("GET /api/device/state", a.deviceState)
	mux.HandleFunc("POST /api/device-token", a.deviceToken)
	mux.HandleFunc("POST /api/watch", a.watch)
	return mux
}

// deviceOK checks the camera's device key, sent as a bearer token.
func (a *app) deviceOK(w http.ResponseWriter, r *http.Request) bool {
	if err := a.check(); err != nil {
		jsonError(w, http.StatusInternalServerError, err.Error())
		return false
	}
	key := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if subtle.ConstantTimeCompare([]byte(key), []byte(a.cfg.deviceKey)) != 1 {
		jsonError(w, http.StatusUnauthorized, "wrong device key")
		return false
	}
	return true
}

// deviceState tells the camera whether a visitor asked for it lately, and
// uses the request up when the answer is yes.
func (a *app) deviceState(w http.ResponseWriter, r *http.Request) {
	if !a.deviceOK(w, r) {
		return
	}
	a.mu.Lock()
	wanted := a.now().Before(a.wantedUntil)
	if wanted {
		a.wantedUntil = time.Time{}
	}
	a.mu.Unlock()
	writeJSON(w, map[string]bool{"stream": wanted})
}

// deviceToken gives the camera a token that publishes the camera source into
// its room and nothing else. The camera passes the same request to the SDK
// as GetToken, so a visit longer than the hour keeps going.
func (a *app) deviceToken(w http.ResponseWriter, r *http.Request) {
	if !a.deviceOK(w, r) {
		return
	}
	token, err := a.minter.Mint(purpleume.TokenOptions{
		Room:     a.cfg.room,
		Identity: cameraIdentity,
		Name:     "Wildlife camera",
		TTL:      time.Hour,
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
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write([]byte(token))
}

// watch gives a visitor a token that can watch but not publish or send
// messages, and asks the camera to come online.
func (a *app) watch(w http.ResponseWriter, r *http.Request) {
	if err := a.check(); err != nil {
		jsonError(w, http.StatusInternalServerError, err.Error())
		return
	}
	var req struct {
		Passcode string `json:"passcode"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil {
		jsonError(w, http.StatusBadRequest, "send JSON")
		return
	}
	if subtle.ConstantTimeCompare([]byte(req.Passcode), []byte(a.cfg.viewerPasscode)) != 1 {
		jsonError(w, http.StatusForbidden, "wrong passcode")
		return
	}
	token, err := a.minter.Mint(purpleume.TokenOptions{
		Room:     a.cfg.room,
		Identity: "visitor-" + randomID(),
		Name:     "Visitor",
		TTL:      time.Hour,
		Grants:   &purpleume.Grants{Publish: new(false), Message: new(false)},
	})
	if err != nil {
		jsonError(w, http.StatusInternalServerError, err.Error())
		return
	}
	a.mu.Lock()
	a.wantedUntil = a.now().Add(wakeFor)
	a.mu.Unlock()
	writeJSON(w, map[string]string{"token": token, "camera": cameraIdentity})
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
