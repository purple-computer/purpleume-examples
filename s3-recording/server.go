package main

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"path"
	"regexp"
	"strings"
	"sync"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
)

// Room names are 1 to 128 characters of A-Z a-z 0-9 _ . : - (concepts docs).
var roomName = regexp.MustCompile(`^[A-Za-z0-9_.:-]{1,128}$`)

// status of a recording, as GET /recordings/{room} reports it.
type status struct {
	Room      string    `json:"room"`
	State     string    `json:"state"` // recording, uploading, uploaded or failed
	Session   string    `json:"session,omitempty"`
	StartedAt time.Time `json:"startedAt"`
	Keys      []string  `json:"keys,omitempty"` // objects in the bucket, manifest.json last
	Error     string    `json:"error,omitempty"`
}

// recorder runs one recording per room, each in its own goroutine.
type recorder struct {
	cfg    config
	minter *purpleume.TokenMinter
	client *purpleume.Client // for the "recording" messages; nil in tests
	bucket *bucket
	// join records a room into dir; record in the service, a stand-in in tests.
	join func(ctx context.Context, room, dir string) (*manifest, error)

	// ctx ends when the service stops: recordings leave their rooms and
	// upload what they have.
	ctx context.Context

	mu    sync.Mutex
	rooms map[string]*status
	wg    sync.WaitGroup
}

func newRecorder(ctx context.Context, cfg config, client *purpleume.Client, b *bucket) *recorder {
	r := &recorder{
		ctx:    ctx,
		cfg:    cfg,
		minter: purpleume.NewTokenMinter(cfg.secret),
		client: client,
		bucket: b,
		rooms:  map[string]*status{},
	}
	r.join = r.record
	return r
}

func (r *recorder) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		_, _ = w.Write([]byte("ok\n"))
	})
	mux.HandleFunc("POST /recordings", r.authorized(r.start))
	mux.HandleFunc("GET /recordings/{room}", r.authorized(r.get))
	return mux
}

// authorized lets through only callers that send RECORDER_PASSCODE as a
// bearer token: your application's server, never a browser.
func (r *recorder) authorized(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		got, ok := strings.CutPrefix(req.Header.Get("Authorization"), "Bearer ")
		if r.cfg.passcode == "" || !ok || subtle.ConstantTimeCompare([]byte(got), []byte(r.cfg.passcode)) != 1 {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
			return
		}
		next(w, req)
	}
}

// start handles POST /recordings {"room": "..."}: it answers at once and
// records in the background.
func (r *recorder) start(w http.ResponseWriter, req *http.Request) {
	var body struct {
		Room string `json:"room"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, req.Body, 4096)).Decode(&body); err != nil || !roomName.MatchString(body.Room) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "send {\"room\": \"<room name>\"}"})
		return
	}
	r.mu.Lock()
	if s := r.rooms[body.Room]; s != nil && (s.State == "recording" || s.State == "uploading") {
		r.mu.Unlock()
		writeJSON(w, http.StatusConflict, map[string]string{"error": "already recording this room"})
		return
	}
	active := 0
	for _, s := range r.rooms {
		if s.State == "recording" || s.State == "uploading" {
			active++
		}
	}
	if active >= r.cfg.max {
		r.mu.Unlock()
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "too many recordings at once"})
		return
	}
	s := &status{Room: body.Room, State: "recording", StartedAt: time.Now().UTC()}
	r.rooms[body.Room] = s
	snapshot := *s
	r.mu.Unlock()

	r.wg.Add(1)
	go func() {
		defer r.wg.Done()
		r.run(r.ctx, body.Room)
	}()
	writeJSON(w, http.StatusAccepted, snapshot)
}

func (r *recorder) get(w http.ResponseWriter, req *http.Request) {
	r.mu.Lock()
	s := r.rooms[req.PathValue("room")]
	var snapshot status
	if s != nil {
		snapshot = *s
	}
	r.mu.Unlock()
	if s == nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "not recorded since the service started"})
		return
	}
	writeJSON(w, http.StatusOK, snapshot)
}

// run records one session of a room, uploads it, and deletes the local files
// once they are in the bucket.
func (r *recorder) run(ctx context.Context, room string) {
	dir, err := os.MkdirTemp(r.cfg.dir, "rec-")
	if err != nil {
		r.finish(room, nil, nil, err)
		return
	}
	m, err := r.join(ctx, room, dir)
	if err != nil && (m == nil || len(m.Files) == 0) {
		_ = os.RemoveAll(dir)
		r.finish(room, m, nil, err)
		return
	}
	if err != nil {
		log.Printf("%s: %v (uploading what was recorded)", room, err)
	}
	r.mu.Lock()
	r.rooms[room].State, r.rooms[room].Session = "uploading", m.Session
	r.mu.Unlock()
	log.Printf("%s: uploading %d files", room, len(m.Files))

	// Uploads get their own time limit; they are not stopped by the end of
	// the request or of the room.
	upCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Minute)
	defer cancel()
	keys, err := r.bucket.upload(upCtx, dir, m)
	if err != nil {
		log.Printf("%s: the files stay in %s", room, dir)
		r.finish(room, m, keys, err)
		return
	}
	_ = os.RemoveAll(dir)
	r.finish(room, m, keys, nil)
}

func (r *recorder) finish(room string, m *manifest, keys []string, err error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	s := r.rooms[room]
	s.Keys = keys
	if m != nil {
		s.Session = m.Session
	}
	if err != nil {
		s.State, s.Error = "failed", err.Error()
		log.Printf("%s: %v", room, err)
		return
	}
	s.State = "uploaded"
	log.Printf("%s: uploaded %d objects to %s", room, len(keys), path.Dir(keys[len(keys)-1]))
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}
