package main

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	_ "embed"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
)

//go:embed index.html
var indexPage []byte

// roomName is what the host may call a show: it is also a directory name.
var roomName = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)

// recordingID is the directory of one recording: its start time in UTC.
var recordingID = regexp.MustCompile(`^[0-9]{8}-[0-9]{6}$`)

// recordingFile is the name of a file in a recording's directory.
var recordingFile = regexp.MustCompile(`^([0-9]{7}-[A-Za-z0-9_-]{1,80}\.ogg|manifest\.json)$`)

type service struct {
	minter   *purpleume.TokenMinter
	secret   string // the API key secret: also the key of the invite codes
	passcode string // HOST_PASSCODE
	dir      string // where the recordings go
	idle     time.Duration
	ctx      context.Context

	mu      sync.Mutex
	running map[string]*recording // by room

	// start is rtc's join, replaced in the tests.
	start func(ctx context.Context, room string) (*recording, error)
}

func newService(ctx context.Context, secret, passcode, dir string, idle time.Duration) *service {
	s := &service{minter: purpleume.NewTokenMinter(secret), secret: secret, passcode: passcode, dir: dir, idle: idle, ctx: ctx, running: map[string]*recording{}}
	s.start = func(ctx context.Context, room string) (*recording, error) {
		return start(ctx, s.minter, s.dir, room, s.idle)
	}
	return s
}

func (s *service) routes() http.Handler {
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
	mux.HandleFunc("POST /api/token", s.token)
	mux.HandleFunc("POST /api/record", s.hostOnly(s.record))
	mux.HandleFunc("GET /api/recordings", s.hostOnly(s.list))
	mux.HandleFunc("GET /api/recordings/{room}/{id}/{file}", s.hostOnly(s.download))
	return mux
}

// inviteCode is what a guest's link carries for a room: an HMAC of the room
// name with the API key secret. Only this server can make one, and it opens
// that room only.
func (s *service) inviteCode(room string) string {
	m := hmac.New(sha256.New, []byte(s.secret))
	m.Write([]byte("podcast-invite:" + room))
	return base64.RawURLEncoding.EncodeToString(m.Sum(nil)[:18])
}

// isHost compares the passcode in constant time.
func (s *service) isHost(given string) bool {
	return s.passcode != "" && subtle.ConstantTimeCompare([]byte(given), []byte(s.passcode)) == 1
}

func (s *service) hostOnly(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !s.isHost(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")) {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "host passcode required"})
			return
		}
		next(w, r)
	}
}

// token: POST /api/token {"room", "name", "passcode"} for the host, or
// {"room", "name", "invite"} for a guest. Answers the connection token, the
// identity, and for the host the guests' invite code.
func (s *service) token(w http.ResponseWriter, r *http.Request) {
	var in struct{ Room, Name, Passcode, Invite string }
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&in); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "send JSON"})
		return
	}
	name := strings.TrimSpace(in.Name)
	if !roomName.MatchString(in.Room) || name == "" || len(name) > 40 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "room: letters, digits, - and _; name: 1 to 40 characters"})
		return
	}
	host := in.Passcode != "" && s.isHost(in.Passcode)
	guest := in.Invite != "" && hmac.Equal([]byte(in.Invite), []byte(s.inviteCode(in.Room)))
	if !host && !guest {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "wrong passcode or invite link"})
		return
	}
	// The identity names the speaker's file, so it is unique per join.
	identity := slug(name) + "-" + randomHex(2)
	token, err := speakerToken(s.minter, in.Room, identity, name)
	if err != nil {
		log.Printf("mint: %v", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "internal error"})
		return
	}
	out := map[string]any{"token": token, "identity": identity, "host": host}
	if host {
		out["invite"] = s.inviteCode(in.Room)
	}
	writeJSON(w, http.StatusOK, out)
}

// speakerToken mints the token of a host or guest: microphone only, in a
// room limited to audio, and messages for the recording indicator.
func speakerToken(minter *purpleume.TokenMinter, room, identity, name string) (string, error) {
	return minter.Mint(purpleume.TokenOptions{
		Room:     room,
		Identity: identity,
		Name:     name,
		TTL:      10 * time.Minute, // to join; people already in the call stay connected
		Grants: &purpleume.Grants{
			Publish:   purpleume.Ptr(true),
			Subscribe: purpleume.Ptr(true),
			Sources:   []purpleume.TrackSource{purpleume.SourceMicrophone},
			Message:   purpleume.Ptr(false),
		},
		MaxResolution: purpleume.ResolutionAudio,
	})
}

// record: POST /api/record {"room", "action": "start"|"stop"}. Host only.
func (s *service) record(w http.ResponseWriter, r *http.Request) {
	var in struct{ Room, Action string }
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&in); err != nil || !roomName.MatchString(in.Room) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "send {\"room\", \"action\"}"})
		return
	}
	s.mu.Lock()
	rec := s.running[in.Room]
	if rec != nil {
		select {
		case <-rec.done: // it stopped by itself: the room emptied
			delete(s.running, in.Room)
			rec = nil
		default:
		}
	}
	switch in.Action {
	case "start":
		if rec != nil {
			s.mu.Unlock()
			writeJSON(w, http.StatusConflict, map[string]string{"error": "already recording"})
			return
		}
		// Joining takes a second or two; other requests wait meanwhile.
		rec, err := s.start(s.ctx, in.Room)
		if err != nil {
			s.mu.Unlock()
			log.Printf("start %s: %v", in.Room, err)
			writeJSON(w, http.StatusBadGateway, map[string]string{"error": "the recorder could not join: " + err.Error()})
			return
		}
		s.running[in.Room] = rec
		s.mu.Unlock()
		writeJSON(w, http.StatusOK, map[string]any{"recording": true, "id": rec.m.ID})
	case "stop":
		delete(s.running, in.Room)
		s.mu.Unlock()
		if rec == nil {
			writeJSON(w, http.StatusConflict, map[string]string{"error": "not recording"})
			return
		}
		rec.stop()
		rec.mu.Lock()
		m := rec.m
		rec.mu.Unlock()
		writeJSON(w, http.StatusOK, map[string]any{"recording": false, "manifest": m})
	default:
		s.mu.Unlock()
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "action: start or stop"})
	}
}

// list: GET /api/recordings?room=NAME, the manifests of that room, newest first.
func (s *service) list(w http.ResponseWriter, r *http.Request) {
	room := r.URL.Query().Get("room")
	if !roomName.MatchString(room) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "room?"})
		return
	}
	out := []manifest{}
	dirs, _ := os.ReadDir(filepath.Join(s.dir, room))
	for _, d := range dirs {
		b, err := os.ReadFile(filepath.Join(s.dir, room, d.Name(), "manifest.json"))
		var m manifest
		if err == nil && json.Unmarshal(b, &m) == nil {
			out = append(out, m)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID > out[j].ID })
	writeJSON(w, http.StatusOK, map[string]any{"recordings": out})
}

// download serves one file of a recording. Names are checked against the
// patterns of what the recorder writes; nothing else is served.
func (s *service) download(w http.ResponseWriter, r *http.Request) {
	room, id, file := r.PathValue("room"), r.PathValue("id"), r.PathValue("file")
	if !roomName.MatchString(room) || !recordingID.MatchString(id) || !recordingFile.MatchString(file) {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	if strings.HasSuffix(file, ".ogg") {
		w.Header().Set("Content-Type", "audio/ogg")
		w.Header().Set("Content-Disposition", `attachment; filename="`+room+"-"+file+`"`)
	}
	http.ServeFile(w, r, filepath.Join(s.dir, room, id, file))
}

// stopAll stops every recording, for a clean shutdown.
func (s *service) stopAll() {
	s.mu.Lock()
	all := s.running
	s.running = map[string]*recording{}
	s.mu.Unlock()
	for _, rec := range all {
		rec.stop()
	}
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func slug(name string) string {
	s := strings.Trim(unsafeChars.ReplaceAllString(strings.ToLower(name), "-"), "-_")
	if len(s) > 24 {
		s = s[:24]
	}
	if s == "" {
		return "speaker"
	}
	return s
}

func randomHex(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}
