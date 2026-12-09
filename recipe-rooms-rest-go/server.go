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
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
)

//go:embed index.html join.html
var pages embed.FS

const (
	// callTimeout bounds every call to purpleUMe, so a slow call cannot hang a page.
	callTimeout = 10 * time.Second
	// openEarly is how long before its start a session's join page opens.
	openEarly = 5 * time.Minute
	// maxSession is the longest session the schedule accepts.
	maxSession = 12 * time.Hour
	// maxTokenTTL is how long a token can be used to join. People who joined
	// stay connected after it expires.
	maxTokenTTL = 10 * time.Minute
)

// roomName is this app's naming rule: lowercase, digits and dashes. purpleUMe
// accepts more; a rule of your own keeps names readable in logs.
var roomName = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{2,63}$`)

type server struct {
	client        *purpleume.Client
	minter        *purpleume.TokenMinter
	adminPasscode string
	roomPasscode  string
	schedule      *schedule
	limiter       *failureLimiter
	now           func() time.Time
}

func (s *server) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	})
	mux.Handle("GET /{$}", page("index.html"))
	mux.Handle("GET /join", page("join.html"))

	// Staff routes need ADMIN_PASSCODE.
	mux.Handle("POST /api/sessions", s.staff(s.addSession))
	mux.Handle("GET /api/sessions", s.staff(s.listSessions))
	mux.Handle("DELETE /api/rooms/{room}", s.staff(s.closeRoomRoute))
	// The join page needs ROOM_PASSCODE, in the body.
	mux.HandleFunc("POST /api/token", s.mintToken)
	return mux
}

func page(name string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.ServeFileFS(w, r, pages, name)
	})
}

// ------------------------------------------------------------- schedule

// session is a planned room: its name and when people may be in it. In your
// application this is a row in your database.
type session struct {
	Room     string     `json:"room"`
	StartsAt time.Time  `json:"startsAt"`
	EndsAt   time.Time  `json:"endsAt"`
	ClosedAt *time.Time `json:"closedAt,omitempty"`
}

func (ss session) joinable(now time.Time) bool {
	return ss.ClosedAt == nil && !now.Before(ss.StartsAt.Add(-openEarly)) && now.Before(ss.EndsAt)
}

type schedule struct {
	mu       sync.Mutex
	sessions map[string]*session
}

func newSchedule() *schedule { return &schedule{sessions: map[string]*session{}} }

func (sc *schedule) add(ss session, now time.Time) error {
	sc.mu.Lock()
	defer sc.mu.Unlock()
	if old, ok := sc.sessions[ss.Room]; ok && old.ClosedAt == nil && now.Before(old.EndsAt) {
		return badRequest("that room name is already scheduled; choose another")
	}
	sc.sessions[ss.Room] = &ss
	return nil
}

func (sc *schedule) get(room string) (session, bool) {
	sc.mu.Lock()
	defer sc.mu.Unlock()
	ss, ok := sc.sessions[room]
	if !ok {
		return session{}, false
	}
	return *ss, true
}

func (sc *schedule) all() []session {
	sc.mu.Lock()
	defer sc.mu.Unlock()
	out := make([]session, 0, len(sc.sessions))
	for _, ss := range sc.sessions {
		out = append(out, *ss)
	}
	slices.SortFunc(out, func(a, b session) int { return a.StartsAt.Compare(b.StartsAt) })
	return out
}

func (sc *schedule) markClosed(room string, at time.Time) {
	sc.mu.Lock()
	defer sc.mu.Unlock()
	if ss, ok := sc.sessions[room]; ok && ss.ClosedAt == nil {
		ss.ClosedAt = &at
	}
}

// addSession puts a room name on the schedule. Nothing is sent to purpleUMe:
// the room starts when the first person joins with a token for it.
func (s *server) addSession(w http.ResponseWriter, r *http.Request) error {
	var in session
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		return badRequest(`send JSON: {"room": "...", "startsAt": "2026-12-09T10:00:00Z", "endsAt": "..."}`)
	}
	now := s.now()
	switch {
	case !roomName.MatchString(in.Room):
		return badRequest("room: 3 to 64 lowercase letters, digits or dashes")
	case !in.EndsAt.After(in.StartsAt) || in.EndsAt.Sub(in.StartsAt) > maxSession:
		return badRequest("endsAt must be after startsAt, at most 12 hours later")
	case !in.EndsAt.After(now):
		return badRequest("that session has already ended")
	}
	in.ClosedAt = nil
	if err := s.schedule.add(in, now); err != nil {
		return err
	}
	audit(r, "schedule", in.Room)
	writeJSON(w, http.StatusCreated, in)
	return nil
}

// ---------------------------------------------------------------- rooms

type sessionRow struct {
	session
	// State: scheduled (not open yet), open (people may join, nobody has),
	// live (someone is in the room), ended.
	State            string `json:"state"`
	ParticipantCount int    `json:"participantCount"`
}

// listSessions answers with the schedule next to the rooms that are live now.
// The REST API lists only rooms with people in them, so the schedule is what
// shows the planned but empty ones.
func (s *server) listSessions(w http.ResponseWriter, r *http.Request) error {
	ctx, cancel := context.WithTimeout(r.Context(), callTimeout)
	defer cancel()
	live := map[string]purpleume.Room{}
	for room, err := range s.client.Rooms.ListAll(ctx, nil) {
		if err != nil {
			return err
		}
		live[room.Name] = room
	}

	now := s.now()
	rows := []sessionRow{}
	for _, ss := range s.schedule.all() {
		row := sessionRow{session: ss}
		room, isLive := live[ss.Room]
		delete(live, ss.Room)
		switch {
		case isLive:
			row.State, row.ParticipantCount = "live", room.ParticipantCount
		case ss.joinable(now):
			row.State = "open"
		case now.Before(ss.StartsAt):
			row.State = "scheduled"
		default:
			row.State = "ended"
		}
		rows = append(rows, row)
	}
	// Live rooms that are not on the schedule: started with a token from
	// somewhere else, for example another app of the same project.
	other := []purpleume.Room{}
	for _, room := range live {
		other = append(other, room)
	}
	writeJSON(w, http.StatusOK, map[string]any{"sessions": rows, "unscheduled": other})
	return nil
}

func (s *server) closeRoomRoute(w http.ResponseWriter, r *http.Request) error {
	room := r.PathValue("room")
	if err := s.closeRoom(r.Context(), room); err != nil {
		return err
	}
	audit(r, "close", room)
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// purpleume:excerpt start
// closeRoom ends a room for everyone: every participant is disconnected.
// Joining again with a valid token would start it anew, which is why the
// session is also marked closed, so the token route stops minting for it.
func (s *server) closeRoom(ctx context.Context, room string) error {
	ctx, cancel := context.WithTimeout(ctx, callTimeout)
	defer cancel()
	// DELETE /v1/rooms/{room}
	if err := s.client.Rooms.Close(ctx, room, nil); err != nil {
		return err
	}
	s.schedule.markClosed(room, s.now())
	return nil
}

// closeEnded closes the live rooms whose session is over; sweep runs it
// every 30 seconds. A room nobody is in answers not_found: nothing to close.
func (s *server) closeEnded(ctx context.Context) {
	now := s.now()
	for _, ss := range s.schedule.all() {
		if ss.ClosedAt != nil || now.Before(ss.EndsAt) {
			continue
		}
		err := s.closeRoom(ctx, ss.Room)
		var apiErr *purpleume.APIError
		if errors.As(err, &apiErr) && apiErr.Code == purpleume.CodeNotFound {
			s.schedule.markClosed(ss.Room, now)
			err = nil
		}
		if err != nil {
			log.Printf("sweep: could not close %q: %v", ss.Room, err)
			continue
		}
		log.Printf("audit: close room=%q by=sweep", ss.Room)
	}
}

// purpleume:excerpt end

// sweep closes the rooms whose session has ended, so a tab left open does not
// keep a room live into the next slot.
func (s *server) sweep(ctx context.Context, every time.Duration) {
	t := time.NewTicker(every)
	defer t.Stop()
	for {
		s.closeEnded(ctx)
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

// --------------------------------------------------------------- tokens

// mintToken signs a connection token locally, without a call to purpleUMe,
// only for a scheduled room inside its window.
func (s *server) mintToken(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
	var in struct {
		Room     string `json:"room"`
		Name     string `json:"name"`
		Passcode string `json:"passcode"`
	}
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		writeError(w, badRequest(`send JSON: {"room": "...", "name": "...", "passcode": "..."}`))
		return
	}
	if !s.checkPasscode(w, r, in.Passcode, s.roomPasscode) {
		return
	}
	// Who: whoever has ROOM_PASSCODE. Which room: only a scheduled one, while
	// it is open. In your application, also check the user is booked for it.
	ss, ok := s.schedule.get(in.Room)
	now := s.now()
	if !ok || !ss.joinable(now) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "that session is not open now"})
		return
	}
	identity := identityFromName(in.Name)
	if identity == "" {
		writeError(w, badRequest("type a name with letters or digits"))
		return
	}
	// Long enough to join, and never past the end of the session.
	ttl := min(maxTokenTTL, ss.EndsAt.Sub(now).Truncate(time.Second))
	ttl = max(ttl, time.Minute)
	token, err := s.minter.Mint(purpleume.TokenOptions{
		Room:     ss.Room,
		Identity: identity,
		Name:     in.Name,
		TTL:      ttl,
		Grants: &purpleume.Grants{
			Publish:   purpleume.Ptr(true),
			Subscribe: purpleume.Ptr(true),
			Sources:   []purpleume.TrackSource{purpleume.SourceCamera, purpleume.SourceMicrophone},
			Message:   purpleume.Ptr(false),
		},
	})
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"token": token, "identity": identity, "endsAt": ss.EndsAt})
}

var notSlug = regexp.MustCompile(`[^a-z0-9]+`)

// identityFromName makes an identity from the typed name. In your
// application the identity is your user id, from the session.
func identityFromName(name string) string {
	id := strings.Trim(notSlug.ReplaceAllString(strings.ToLower(name), "-"), "-")
	if len(id) > 32 {
		id = strings.Trim(id[:32], "-")
	}
	return id
}

// --------------------------------------------------------------- access

// staff lets a request through only with "Authorization: Bearer <ADMIN_PASSCODE>".
// The page keeps the passcode in sessionStorage and sends it as a header, not
// a cookie, so another site cannot make the browser call these routes.
func (s *server) staff(next func(http.ResponseWriter, *http.Request) error) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		given, _ := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		if !s.checkPasscode(w, r, given, s.adminPasscode) {
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
		if err := next(w, r); err != nil {
			writeError(w, err)
		}
	})
}

// checkPasscode compares in constant time and blocks an address for a minute
// after 10 wrong tries. It answers the request itself when it returns false.
func (s *server) checkPasscode(w http.ResponseWriter, r *http.Request, given, want string) bool {
	ip := clientIP(r)
	if s.limiter.blocked(ip) {
		writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": "too many wrong passcodes, wait a minute"})
		return false
	}
	a, b := sha256.Sum256([]byte(given)), sha256.Sum256([]byte(want))
	if subtle.ConstantTimeCompare(a[:], b[:]) != 1 {
		s.limiter.fail(ip)
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "wrong passcode"})
		return false
	}
	return true
}

// --------------------------------------------------------------- helpers

type requestError struct{ message string }

func (e *requestError) Error() string { return e.message }

func badRequest(message string) error { return &requestError{message} }

// writeError answers with purpleUMe's own status and error code when the
// REST API refused the call, so the page can say not_found as it is.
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

// audit writes what staff did to the log. Keep it in your database, with
// who did it and when.
func audit(r *http.Request, action, room string) {
	log.Printf("audit: %s room=%q from=%s", action, room, clientIP(r))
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
