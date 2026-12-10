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

var (
	//go:embed index.html
	indexPage []byte
	//go:embed sound.mjs
	soundModule []byte
)

// cameraIdentity is the Pi's identity in the room; the page plays only its tracks.
const cameraIdentity = "nursery-camera"

type config struct {
	apiSecret      string
	deviceKey      string
	parentPasscode string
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
	case len(a.cfg.parentPasscode) < 12:
		return errors.New("set PARENT_PASSCODE (12 characters or more)")
	case !purpleume.ValidRoom(a.cfg.room):
		return errors.New("NURSERY_ROOM is not a valid room name")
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
	mux.HandleFunc("GET /sound.mjs", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache")
		_, _ = w.Write(soundModule)
	})
	mux.HandleFunc("POST /api/device-token", a.deviceToken)
	mux.HandleFunc("POST /api/parent-token", a.parentToken)
	return mux
}

// deviceToken answers the Pi, which sends its device key as a bearer token.
// The token publishes the camera and the microphone into the nursery's room
// and nothing else. WHIP checks it only when a stream starts, and the Pi asks
// for a new one before every start.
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
		Name:     "Nursery",
		TTL:      10 * time.Minute,
		Grants: &purpleume.Grants{
			Publish:   new(true),
			Subscribe: new(false),
			Sources:   []purpleume.TrackSource{purpleume.SourceCamera, purpleume.SourceMicrophone},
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

// parentToken gives a parent a token that watches and listens: no camera, no
// microphone, no messages. The page asks again with the same passcode when
// the SDK reconnects after the hour.
func (a *app) parentToken(w http.ResponseWriter, r *http.Request) {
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
	if subtle.ConstantTimeCompare([]byte(req.Passcode), []byte(a.cfg.parentPasscode)) != 1 {
		jsonError(w, http.StatusForbidden, "wrong passcode")
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" || utf8.RuneCountInString(name) > 40 {
		name = "Parent"
	}
	token, err := a.minter.Mint(purpleume.TokenOptions{
		Room:     a.cfg.room,
		Identity: "parent-" + randomID(),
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
