package main

import (
	"crypto/rand"
	"crypto/subtle"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"log"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
)

//go:embed index.html
var indexPage []byte

// server is the HTTP side: the page to try the relay, its tokens, and the
// relay's state.
type server struct {
	cfg    config
	minter *purpleume.TokenMinter

	mu    sync.Mutex
	state string
	err   string
}

func (s *server) set(state string, err error) {
	msg := ""
	if err != nil {
		msg = err.Error()
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.state != state || s.err != msg {
		if msg != "" {
			log.Printf("%s: %s", state, msg)
		} else {
			log.Print(state)
		}
	}
	s.state, s.err = state, msg
}

func (s *server) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		// The process is up and serving. Whether it relays is in /status.
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		_, _ = w.Write([]byte("ok\n"))
	})
	mux.HandleFunc("GET /status", func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		defer s.mu.Unlock()
		writeJSON(w, http.StatusOK, map[string]any{"stage": s.cfg.stage, "audience": s.cfg.audience, "state": s.state, "error": s.err})
	})
	mux.HandleFunc("GET /api/rooms", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"stage": s.cfg.stage, "audience": s.cfg.audience, "stagePrefix": stagePrefix})
	})
	mux.HandleFunc("POST /api/token", s.token)
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache")
		_, _ = w.Write(indexPage)
	})
	return mux
}

// token: POST /api/token {"room", "name", "passcode"}. The stage needs
// SPEAKER_PASSCODE, an audience room AUDIENCE_PASSCODE; no other room is
// served. Replace the passcodes with your own sign-in.
func (s *server) token(w http.ResponseWriter, r *http.Request) {
	var in struct{ Room, Name, Passcode string }
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&in); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "send JSON"})
		return
	}
	name := strings.TrimSpace(in.Name)
	if name == "" || len(name) > 40 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "name: 1 to 40 characters"})
		return
	}
	var want string
	switch {
	case in.Room == s.cfg.stage && in.Room != "":
		want = s.cfg.speakerPasscode
	case slices.Contains(s.cfg.audience, in.Room):
		want = s.cfg.audiencePasscode
	default:
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "no such room"})
		return
	}
	if len(want) < 12 || subtle.ConstantTimeCompare([]byte(in.Passcode), []byte(want)) != 1 {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "wrong passcode"})
		return
	}
	token, err := s.minter.Mint(purpleume.TokenOptions{
		Room: in.Room,
		// Random, so that nobody can take the relay's identity or a
		// relayed speaker's "stage:" one.
		Identity: "user-" + randomHex(4),
		Name:     name,
		TTL:      10 * time.Minute, // to join; people already in the call stay connected
		Grants: &purpleume.Grants{
			Publish:   purpleume.Ptr(true),
			Subscribe: purpleume.Ptr(true),
			Sources:   []purpleume.TrackSource{purpleume.SourceCamera, purpleume.SourceMicrophone, purpleume.SourceScreen},
			Message:   purpleume.Ptr(false),
		},
		// Every token of a room has the same maxResolution as the relay's.
		MaxResolution: s.cfg.resolution,
	})
	if err != nil {
		log.Printf("mint: %v", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "internal error"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"token": token})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func randomHex(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}
