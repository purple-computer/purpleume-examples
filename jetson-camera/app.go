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
	"time"
	"unicode/utf8"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
)

//go:embed index.html
var indexPage []byte

// cameraIdentity is the Jetson's identity in the room. The page plays only
// its video and trusts only its detections.
const cameraIdentity = "jetson-camera"

type config struct {
	apiSecret      string
	deviceKey      string
	viewerPasscode string
	room           string
}

type app struct {
	cfg    config
	minter *purpleume.TokenMinter
}

func newApp(cfg config, minter *purpleume.TokenMinter) *app {
	return &app{cfg: cfg, minter: minter}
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
	mux.HandleFunc("POST /api/device-token", a.deviceToken)
	mux.HandleFunc("POST /api/viewer-token", a.viewerToken)
	return mux
}

// deviceToken answers the Jetson, which sends its device key as a bearer
// token. The token publishes the camera and sends messages (the detections)
// into the camera's room: no microphone, no receiving. The program passes a
// GetToken to the SDK, which asks again when it reconnects after the hour.
func (a *app) deviceToken(w http.ResponseWriter, r *http.Request) {
	if err := a.check(); err != nil {
		jsonError(w, http.StatusInternalServerError, err.Error())
		return
	}
	key := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if subtle.ConstantTimeCompare([]byte(key), []byte(a.cfg.deviceKey)) != 1 {
		jsonError(w, http.StatusUnauthorized, "wrong device key")
		return
	}
	token, err := a.minter.Mint(purpleume.TokenOptions{
		Room:     a.cfg.room,
		Identity: cameraIdentity,
		Name:     "Jetson camera",
		TTL:      time.Hour,
		Grants: &purpleume.Grants{
			Publish:   new(true),
			Subscribe: new(false),
			Sources:   []purpleume.TrackSource{purpleume.SourceCamera},
			Message:   new(true),
		},
	})
	if err != nil {
		jsonError(w, http.StatusInternalServerError, err.Error())
		return
	}
	// Plain text: the whole answer is the token.
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write([]byte(token))
}

// viewerToken gives a viewer a token that watches: no camera, no microphone,
// no messages of its own (receiving messages needs no grant). The page asks
// again with the same passcode when the SDK reconnects after the hour.
func (a *app) viewerToken(w http.ResponseWriter, r *http.Request) {
	if err := a.check(); err != nil {
		jsonError(w, http.StatusInternalServerError, err.Error())
		return
	}
	var req struct {
		Passcode string `json:"passcode"`
		Name     string `json:"name"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil {
		jsonError(w, http.StatusBadRequest, "send JSON")
		return
	}
	if subtle.ConstantTimeCompare([]byte(req.Passcode), []byte(a.cfg.viewerPasscode)) != 1 {
		jsonError(w, http.StatusForbidden, "wrong passcode")
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" || utf8.RuneCountInString(name) > 40 {
		name = "Viewer"
	}
	token, err := a.minter.Mint(purpleume.TokenOptions{
		Room:     a.cfg.room,
		Identity: "viewer-" + randomID(),
		Name:     name,
		TTL:      time.Hour,
		Grants:   &purpleume.Grants{Publish: new(false), Message: new(false)},
	})
	if err != nil {
		jsonError(w, http.StatusInternalServerError, err.Error())
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(map[string]string{"token": token, "camera": cameraIdentity})
}

func randomID() string {
	b := make([]byte, 6)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func jsonError(w http.ResponseWriter, status int, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": msg})
}
