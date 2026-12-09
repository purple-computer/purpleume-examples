package main

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"embed"
	"encoding/json"
	"errors"
	"log"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
)

//go:embed index.html
var page embed.FS

// callTimeout bounds every call to purpleUMe, so a stuck network call cannot
// hang an operator's request.
const callTimeout = 10 * time.Second

// tokenTTL is how long a token minted here can be used to join.
const tokenTTL = 10 * time.Minute

type server struct {
	client   *purpleume.Client
	minter   *purpleume.TokenMinter
	passcode string
	limiter  *failureLimiter
}

func (s *server) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	})
	mux.Handle("GET /{$}", http.FileServerFS(page))

	// Every /api route needs the operator passcode.
	mux.Handle("GET /api/rooms", s.operator(s.listRooms))
	mux.Handle("GET /api/rooms/{room}", s.operator(s.getRoom))
	mux.Handle("DELETE /api/rooms/{room}", s.operator(s.closeRoom))
	mux.Handle("DELETE /api/rooms/{room}/participants/{identity}", s.operator(s.removeParticipant))
	mux.Handle("POST /api/rooms/{room}/participants/{identity}/mute", s.operator(s.muteParticipant))
	mux.Handle("POST /api/rooms/{room}/messages", s.operator(s.sendMessage))
	mux.Handle("POST /api/tokens", s.operator(s.mintToken))
	return mux
}

// operator lets a request through only with "Authorization: Bearer <ADMIN_PASSCODE>".
// The page keeps the passcode in sessionStorage and sends it as a header, not
// a cookie, so another site cannot make the browser call these routes.
func (s *server) operator(next func(http.ResponseWriter, *http.Request) error) http.Handler {
	want := sha256.Sum256([]byte(s.passcode))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ip := clientIP(r)
		if s.limiter.blocked(ip) {
			writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": "too many wrong passcodes, wait a minute"})
			return
		}
		given, _ := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		got := sha256.Sum256([]byte(given))
		if subtle.ConstantTimeCompare(got[:], want[:]) != 1 {
			s.limiter.fail(ip)
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "wrong passcode"})
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
		if err := next(w, r); err != nil {
			writeError(w, err)
		}
	})
}

// --------------------------------------------------------------- rooms

func (s *server) listRooms(w http.ResponseWriter, r *http.Request) error {
	ctx, cancel := context.WithTimeout(r.Context(), callTimeout)
	defer cancel()
	rooms := []purpleume.Room{}
	// ListAll fetches the pages one after another.
	for room, err := range s.client.Rooms.ListAll(ctx, nil) {
		if err != nil {
			return err
		}
		rooms = append(rooms, room)
	}
	writeJSON(w, http.StatusOK, map[string]any{"rooms": rooms})
	return nil
}

func (s *server) getRoom(w http.ResponseWriter, r *http.Request) error {
	// purpleume:excerpt start
	ctx, cancel := context.WithTimeout(r.Context(), callTimeout)
	defer cancel()
	name := r.PathValue("room")
	// Not found when nobody is in the room: rooms exist only while someone is in them.
	room, err := s.client.Rooms.Get(ctx, name, nil)
	if err != nil {
		return err
	}
	participants := []purpleume.Participant{}
	for p, err := range s.client.Participants.ListAll(ctx, name, nil) {
		if err != nil {
			return err
		}
		participants = append(participants, p)
	}
	writeJSON(w, http.StatusOK, map[string]any{"room": room, "participants": participants})
	return nil
	// purpleume:excerpt end
}

func (s *server) closeRoom(w http.ResponseWriter, r *http.Request) error {
	ctx, cancel := context.WithTimeout(r.Context(), callTimeout)
	defer cancel()
	room := r.PathValue("room")
	// Disconnects everyone. Joining again with a valid token starts the room anew.
	if err := s.client.Rooms.Close(ctx, room, nil); err != nil {
		return err
	}
	audit(r, "close room", room, "")
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// --------------------------------------------------------- participants

func (s *server) removeParticipant(w http.ResponseWriter, r *http.Request) error {
	ctx, cancel := context.WithTimeout(r.Context(), callTimeout)
	defer cancel()
	room, identity := r.PathValue("room"), r.PathValue("identity")
	// With ban, the identity cannot rejoin this room until its current tokens expire.
	ban := r.URL.Query().Get("ban") == "true"
	if err := s.client.Participants.Remove(ctx, room, identity, &purpleume.RemoveParticipantParams{Ban: ban}); err != nil {
		return err
	}
	action := "remove"
	if ban {
		action = "remove and ban"
	}
	audit(r, action, room, identity)
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (s *server) muteParticipant(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Muted   bool                    `json:"muted"`
		Sources []purpleume.TrackSource `json:"sources"`
	}
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		return badRequest("send JSON: {\"muted\": true, \"sources\": [\"microphone\"]}")
	}
	ctx, cancel := context.WithTimeout(r.Context(), callTimeout)
	defer cancel()
	room, identity := r.PathValue("room"), r.PathValue("identity")
	// A mute from the server holds for this identity and these sources until
	// the room closes, even if they publish again or rejoin. Only the server
	// can lift it, with muted false.
	if err := s.client.Participants.Mute(ctx, room, identity, purpleume.MuteParticipantRequest{Muted: in.Muted, Sources: in.Sources}, nil); err != nil {
		return err
	}
	action := "unmute"
	if in.Muted {
		action = "mute"
	}
	audit(r, action, room, identity)
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// -------------------------------------------------------------- messages

func (s *server) sendMessage(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Payload string `json:"payload"`
		Topic   string `json:"topic"`
	}
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil || in.Payload == "" {
		return badRequest("send JSON: {\"payload\": \"...\", \"topic\": \"announcements\"}")
	}
	ctx, cancel := context.WithTimeout(r.Context(), callTimeout)
	defer cancel()
	room := r.PathValue("room")
	// Everybody in the room who has messages open receives it, without a
	// sender. It is not stored: whoever joins later does not get it.
	if err := s.client.Rooms.SendMessage(ctx, room, purpleume.SendMessageRequest{Payload: in.Payload, Topic: in.Topic}, nil); err != nil {
		return err
	}
	audit(r, "message", room, "")
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// ---------------------------------------------------------------- tokens

// mintToken signs a connection token locally, without a call to purpleUMe:
// for an operator who wants to look into a room. By default the token can
// only watch and listen (publish false); with "publish": true it can also
// send camera and microphone, for example to test a room.
func (s *server) mintToken(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Room     string `json:"room"`
		Identity string `json:"identity"`
		Name     string `json:"name"`
		Publish  bool   `json:"publish"`
	}
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		return badRequest("send JSON: {\"room\": \"...\", \"identity\": \"...\"}")
	}
	grants := &purpleume.Grants{
		Publish:   purpleume.Ptr(in.Publish),
		Subscribe: purpleume.Ptr(true),
		Message:   purpleume.Ptr(false),
	}
	if in.Publish {
		grants.Sources = []purpleume.TrackSource{purpleume.SourceCamera, purpleume.SourceMicrophone}
	}
	token, err := s.minter.Mint(purpleume.TokenOptions{
		Room:     in.Room,
		Identity: in.Identity,
		Name:     in.Name,
		TTL:      tokenTTL,
		Grants:   grants,
	})
	if err != nil {
		return err
	}
	audit(r, "token", in.Room, in.Identity)
	writeJSON(w, http.StatusOK, map[string]any{"token": token, "expiresIn": int(tokenTTL.Seconds())})
	return nil
}

// --------------------------------------------------------------- helpers

type requestError struct{ message string }

func (e *requestError) Error() string { return e.message }

func badRequest(message string) error { return &requestError{message} }

// writeError answers with purpleUMe's own status and error code when the
// REST API refused the call, so the page can say "the room is not open" for
// not_found instead of a generic failure.
func writeError(w http.ResponseWriter, err error) {
	var apiErr *purpleume.APIError
	var invalid *purpleume.ValidationError
	var req *requestError
	switch {
	case errors.As(err, &req):
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": req.message})
	case errors.As(err, &invalid):
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": invalid.Error()})
	case errors.As(err, &apiErr):
		status := apiErr.Status
		if status < 400 || status > 599 {
			status = http.StatusBadGateway
		}
		writeJSON(w, status, map[string]string{"error": apiErr.Code, "message": apiErr.Message})
	case errors.Is(err, context.DeadlineExceeded):
		writeJSON(w, http.StatusGatewayTimeout, map[string]string{"error": "purpleUMe did not answer in time"})
	default:
		log.Printf("error: %v", err)
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "could not reach purpleUMe"})
	}
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// audit writes what an operator did to the log. A real back office keeps
// this in a database, with who did it and why.
func audit(r *http.Request, action, room, identity string) {
	log.Printf("audit: %s room=%q identity=%q from=%s", action, room, identity, clientIP(r))
}

// clientIP is the address the platform's proxy reports, or the peer address.
// On Render and Railway the service is reachable only through their proxy.
func clientIP(r *http.Request) string {
	if fwd := r.Header.Get("X-Forwarded-For"); fwd != "" {
		first, _, _ := strings.Cut(fwd, ",")
		return strings.TrimSpace(first)
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// failureLimiter blocks an address for a minute after 10 wrong passcodes.
type failureLimiter struct {
	mu       sync.Mutex
	failures map[string][]time.Time
	now      func() time.Time
}

func newFailureLimiter() *failureLimiter {
	return &failureLimiter{failures: map[string][]time.Time{}, now: time.Now}
}

const (
	maxFailures   = 10
	failureWindow = time.Minute
)

func (l *failureLimiter) recent(ip string) []time.Time {
	cutoff := l.now().Add(-failureWindow)
	kept := l.failures[ip][:0]
	for _, t := range l.failures[ip] {
		if t.After(cutoff) {
			kept = append(kept, t)
		}
	}
	if len(kept) == 0 {
		delete(l.failures, ip)
		return nil
	}
	l.failures[ip] = kept
	return kept
}

func (l *failureLimiter) blocked(ip string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	return len(l.recent(ip)) >= maxFailures
}

func (l *failureLimiter) fail(ip string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.failures[ip] = append(l.recent(ip), l.now())
}
