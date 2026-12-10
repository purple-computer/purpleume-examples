package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
)

// tokenTTL is how long a token can be used to join. People already in the
// room stay connected; the SDKs ask for a fresh token when they reconnect.
const tokenTTL = 10 * time.Minute

// Room names double as robot identities: robot-07 joins the room robot-07.
var (
	robotID    = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)
	operatorID = regexp.MustCompile(`^op-[0-9a-f]{16}$`)
)

// presenceFunc says whether identity is in room right now.
type presenceFunc func(ctx context.Context, room, identity string) (bool, error)

type server struct {
	cfg      config
	minter   *purpleume.TokenMinter // nil until the settings are complete
	present  presenceFunc
	mu       sync.Mutex
	drivers  map[string]driver // robot -> who holds control
	newIdent func() string
}

type driver struct{ identity, name string }

func newServer(cfg config, minter *purpleume.TokenMinter, present presenceFunc) *server {
	return &server{cfg: cfg, minter: minter, present: present, drivers: map[string]driver{}, newIdent: newIdentity}
}

func (s *server) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("content-type", "text/html; charset=utf-8")
		w.Header().Set("cache-control", "no-cache")
		_, _ = w.Write(indexPage)
	})
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("ok")) })
	mux.HandleFunc("POST /api/robot-token", s.robotToken)
	mux.HandleFunc("POST /api/token", s.operatorToken)
	return mux
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("content-type", "application/json")
	w.Header().Set("cache-control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func fail(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

// samePasscode compares without leaking, through timing, how much matched.
func samePasscode(r *http.Request, expected string) bool {
	given, ok := strings.CutPrefix(r.Header.Get("authorization"), "Bearer ")
	if !ok || given == "" || expected == "" {
		return false
	}
	a, b := sha256.Sum256([]byte(given)), sha256.Sum256([]byte(expected))
	return subtle.ConstantTimeCompare(a[:], b[:]) == 1
}

func readBody(w http.ResponseWriter, r *http.Request, v any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	if err := json.NewDecoder(r.Body).Decode(v); err != nil {
		fail(w, http.StatusBadRequest, "send JSON")
		return false
	}
	return true
}

func (s *server) ready(w http.ResponseWriter) bool {
	if err := s.cfg.check(); err != nil || s.minter == nil {
		log.Printf("token refused: %v", err)
		fail(w, http.StatusInternalServerError, "the server is not configured; see its log")
		return false
	}
	return true
}

func boolp(b bool) *bool { return &b }

// mint signs a token locally, without a request to purpleUMe. The grants are
// written out: a token without grants allows everything.
func (s *server) mint(room, identity, name string, g purpleume.Grants) (string, error) {
	return s.minter.Mint(purpleume.TokenOptions{
		Room: room, Identity: identity, Name: name, TTL: tokenTTL, Grants: &g,
		// The first participant fixes the room's maximum resolution; every
		// token of the room says the same.
		MaxResolution: purpleume.Resolution720p,
	})
}

// robotToken: POST /api/robot-token with `Authorization: Bearer <ROBOT_PASSCODE>`
// and `{"robot":"robot-07"}`. The robot publishes its camera, receives no
// media, and sends and receives messages.
func (s *server) robotToken(w http.ResponseWriter, r *http.Request) {
	if !s.ready(w) {
		return
	}
	if !samePasscode(r, s.cfg.robotPasscode) {
		fail(w, http.StatusUnauthorized, "wrong robot passcode")
		return
	}
	var body struct {
		Robot string `json:"robot"`
	}
	if !readBody(w, r, &body) {
		return
	}
	if !robotID.MatchString(body.Robot) {
		fail(w, http.StatusBadRequest, "robot: letters, digits, - and _, up to 64")
		return
	}
	token, err := s.mint(body.Robot, body.Robot, "Robot "+body.Robot, purpleume.Grants{
		Publish:   boolp(true),
		Subscribe: boolp(false),
		Sources:   []purpleume.TrackSource{purpleume.SourceCamera},
		Message:   boolp(true),
	})
	if err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"token": token, "room": body.Robot})
}

// operatorToken: POST /api/token with `Authorization: Bearer <OPERATOR_PASSCODE>`
// and `{"robot","name","role":"drive"|"watch","identity"?}`. Operators only
// receive. The driver may send messages; watchers may not, so their pages
// cannot send commands even if someone edits them.
func (s *server) operatorToken(w http.ResponseWriter, r *http.Request) {
	if !s.ready(w) {
		return
	}
	if !samePasscode(r, s.cfg.operatorPasscode) {
		fail(w, http.StatusUnauthorized, "wrong passcode")
		return
	}
	var body struct {
		Robot, Name, Role, Identity string
	}
	if !readBody(w, r, &body) {
		return
	}
	name := cleanName(body.Name)
	switch {
	case !robotID.MatchString(body.Robot):
		fail(w, http.StatusBadRequest, "robot: letters, digits, - and _, up to 64")
		return
	case name == "":
		fail(w, http.StatusBadRequest, "name is required")
		return
	case body.Role != "drive" && body.Role != "watch":
		fail(w, http.StatusBadRequest, `role is "drive" or "watch"`)
		return
	case body.Identity != "" && !operatorID.MatchString(body.Identity):
		fail(w, http.StatusBadRequest, "invalid identity")
		return
	}
	identity := body.Identity
	if identity == "" {
		identity = s.newIdent()
	}
	if body.Role == "drive" {
		holder, err := s.claim(r.Context(), body.Robot, driver{identity, name})
		if err != nil {
			log.Printf("control of %s: %v", body.Robot, err)
			fail(w, http.StatusBadGateway, "could not check who is driving; try again")
			return
		}
		if holder.identity != identity {
			writeJSON(w, http.StatusConflict, map[string]string{"error": holder.name + " is driving " + body.Robot, "driver": holder.name})
			return
		}
	}
	token, err := s.mint(body.Robot, identity, name, purpleume.Grants{
		Publish:   boolp(false),
		Subscribe: boolp(true),
		Sources:   []purpleume.TrackSource{},
		Message:   boolp(body.Role == "drive"),
	})
	if err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"token": token, "identity": identity, "robot": body.Robot, "role": body.Role})
}

// claim gives control of robot to d unless somebody else holds it and is
// still in the room. It returns who holds control afterwards. A driver who
// closed the page or lost the connection leaves the room, and the next one
// gets control.
func (s *server) claim(ctx context.Context, robot string, d driver) (driver, error) {
	s.mu.Lock()
	holder, held := s.drivers[robot]
	s.mu.Unlock()
	if held && holder.identity != d.identity {
		ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
		defer cancel()
		in, err := s.present(ctx, robot, holder.identity)
		if err != nil {
			return driver{}, err
		}
		if in {
			return holder, nil
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	// Another request may have claimed it while the room was being checked.
	if now, ok := s.drivers[robot]; ok && now != holder && now.identity != d.identity {
		return now, nil
	}
	s.drivers[robot] = d
	return d, nil
}

// cleanName drops control characters and keeps 40 characters at most.
func cleanName(s string) string {
	s = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || unicode.Is(unicode.Cf, r) {
			return -1
		}
		return r
	}, s)
	s = strings.TrimSpace(s)
	if r := []rune(s); len(r) > 40 {
		s = string(r[:40])
	}
	return s
}

func newIdentity() string {
	b := make([]byte, 8)
	if _, err := rand.Read(b); err != nil {
		panic(errors.New("no randomness"))
	}
	return "op-" + hex.EncodeToString(b)
}
