// Command ai-notetaker-go joins a purpleUMe meeting as a participant that
// receives audio only, records each speaker to an Ogg Opus file, and when
// it leaves, writes a transcript and meeting notes with an OpenAI-style
// speech-to-text and chat API, and sends the notes into the room:
//
//	go run .            then open http://localhost:8080
//
// A host starts and stops the notetaker from the page (or POST
// /api/recordings), with HOST_PASSCODE. See README.md.
package main

import (
	"bufio"
	"context"
	"crypto/sha256"
	"crypto/subtle"
	_ "embed"
	"encoding/json"
	"errors"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"syscall"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
	"github.com/purple-computer/purpleume-go-sdk/rtc"
)

//go:embed index.html
var indexPage []byte

type config struct {
	secret, passcode, dir, resolution, port string
	idle                                    time.Duration
	ai                                      aiConfig
}

func readConfig() config {
	c := config{
		secret:     os.Getenv("PURPLEUME_API_SECRET"),
		passcode:   os.Getenv("HOST_PASSCODE"),
		dir:        envOr("RECORD_DIR", "recordings"),
		resolution: envOr("MAX_RESOLUTION", "720p"),
		port:       envOr("PORT", "8080"),
		idle:       30 * time.Second,
		ai: aiConfig{
			baseURL: os.Getenv("OPENAI_BASE_URL"), apiKey: os.Getenv("OPENAI_API_KEY"),
			sttModel: os.Getenv("OPENAI_STT_MODEL"), chatModel: os.Getenv("OPENAI_CHAT_MODEL"),
			language: os.Getenv("NOTES_LANGUAGE"), prompt: os.Getenv("NOTES_PROMPT"),
		},
	}
	if d, err := time.ParseDuration(os.Getenv("IDLE")); err == nil && d > 0 {
		c.idle = d
	}
	return c
}

// check reports what is missing before a recording can start.
func (c config) check() error {
	switch {
	case c.secret == "":
		return errors.New("set PURPLEUME_API_SECRET in .env (see .env.example)")
	case len(c.passcode) < 12:
		return errors.New("set HOST_PASSCODE to 12 or more characters")
	}
	if _, err := purpleume.KeyIDFromSecret(c.secret); err != nil {
		return errors.New("PURPLEUME_API_SECRET is not an API key secret (pum_sk_...)")
	}
	switch c.resolution {
	case "audio", "720p", "1080p", "2160p":
	default:
		return errors.New("MAX_RESOLUTION is audio, 720p, 1080p or 2160p")
	}
	return c.ai.check()
}

func main() {
	log.SetFlags(log.Ltime)
	loadDotEnv(".env")
	c := readConfig()
	if err := os.MkdirAll(c.dir, 0o755); err != nil {
		log.Fatal(err)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	var rc *recorder
	configErr := c.check()
	if configErr != nil {
		// Keep answering /healthz so the platform shows the service, and say
		// what is missing in the log and to the page.
		log.Print(configErr)
	} else {
		client, err := purpleume.NewClient(c.secret)
		if err != nil {
			log.Fatal(err)
		}
		prompt := c.ai.prompt
		if prompt == "" {
			prompt = defaultPrompt
		}
		rc = &recorder{client: client, minter: purpleume.NewTokenMinter(c.secret), ai: newAIClient(c.ai), prompt: prompt,
			root: c.dir, identity: "notetaker", resolution: c.resolution, idle: c.idle, active: map[string]*recording{}, logf: log.Printf}
		rc.send = rc.sendREST
	}
	srv := &http.Server{Addr: net.JoinHostPort("", c.port), Handler: routes(c, rc, configErr), ReadHeaderTimeout: 10 * time.Second}
	go func() {
		log.Printf("listening on http://localhost:%s", c.port)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatal(err)
		}
	}()
	<-ctx.Done()
	shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = srv.Shutdown(shutdown)
	if rc != nil {
		rc.stopAll() // closes the files, so they are complete; notes being written are cut short
	}
}

var (
	roomName = regexp.MustCompile(`^[A-Za-z0-9_.:-]{1,128}$`)
	recID    = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}-\d{8}-\d{6}$`)
	fileName = regexp.MustCompile(`^[A-Za-z0-9_-]{1,70}\.ogg$|^(manifest\.json|transcript\.txt|notes\.md)$`)
)

func routes(c config, rc *recorder, configErr error) http.Handler {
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
	host := func(h http.HandlerFunc) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			if configErr != nil {
				writeError(w, http.StatusServiceUnavailable, configErr.Error())
				return
			}
			if !passcodeOK(r.Header.Get("Authorization"), c.passcode) {
				writeError(w, http.StatusUnauthorized, "wrong passcode")
				return
			}
			h(w, r)
		}
	}
	mux.HandleFunc("POST /api/recordings", host(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Room string `json:"room"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&body); err != nil || !roomName.MatchString(body.Room) {
			writeError(w, http.StatusBadRequest, "send {\"room\": \"...\"} with a room name of A-Z a-z 0-9 _ . : -")
			return
		}
		rec, err := rc.start(r.Context(), body.Room)
		var rtcErr *rtc.Error
		switch {
		case errors.Is(err, errNobody), errors.Is(err, errBusy):
			writeError(w, http.StatusConflict, err.Error())
		case errors.As(err, &rtcErr):
			writeError(w, http.StatusBadGateway, string(rtcErr.Code)+": "+rtcErr.Message)
		case err != nil:
			writeError(w, http.StatusBadGateway, err.Error())
		default:
			writeJSON(w, http.StatusCreated, map[string]string{"id": rec.ID, "room": rec.Room})
		}
	}))
	mux.HandleFunc("POST /api/recordings/stop", host(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Room string `json:"room"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&body); err != nil || !roomName.MatchString(body.Room) {
			writeError(w, http.StatusBadRequest, "send {\"room\": \"...\"}")
			return
		}
		rec, ok := rc.stopRoom(body.Room)
		if !ok {
			writeError(w, http.StatusNotFound, "this room is not being recorded")
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"id": rec.ID})
	}))
	mux.HandleFunc("GET /api/recordings", host(func(w http.ResponseWriter, r *http.Request) {
		list, err := listRecordings(c.dir)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"recording": rc.activeRooms(), "finished": list})
	}))
	// A file of a finished recording: only names that the recorder writes.
	mux.HandleFunc("GET /api/recordings/{id}/{file}", host(func(w http.ResponseWriter, r *http.Request) {
		id, file := r.PathValue("id"), r.PathValue("file")
		if !recID.MatchString(id) || !fileName.MatchString(file) {
			writeError(w, http.StatusNotFound, "not found")
			return
		}
		if _, err := os.Stat(filepath.Join(c.dir, id, "manifest.json")); err != nil {
			writeError(w, http.StatusNotFound, "not found (or still recording)")
			return
		}
		switch {
		case strings.HasSuffix(file, ".ogg"):
			w.Header().Set("Content-Type", "audio/ogg")
		case strings.HasSuffix(file, ".json"):
			w.Header().Set("Content-Type", "application/json")
		default: // the transcript and the notes: text, never shown as HTML
			w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		}
		w.Header().Set("Content-Disposition", `attachment; filename="`+id+"-"+file+`"`)
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Cache-Control", "no-store")
		http.ServeFile(w, r, filepath.Join(c.dir, id, file))
	}))
	return mux
}

// passcodeOK compares in constant time. Hashing first makes both sides the
// same length.
func passcodeOK(header, passcode string) bool {
	given, ok := strings.CutPrefix(header, "Bearer ")
	if !ok || passcode == "" {
		return false
	}
	a, b := sha256.Sum256([]byte(given)), sha256.Sum256([]byte(passcode))
	return subtle.ConstantTimeCompare(a[:], b[:]) == 1
}

// activeRooms lists the rooms being recorded now.
func (rc *recorder) activeRooms() []string {
	rc.mu.Lock()
	defer rc.mu.Unlock()
	rooms := []string{}
	for room := range rc.active {
		rooms = append(rooms, room)
	}
	sort.Strings(rooms)
	return rooms
}

// listRecordings reads the manifests of the finished recordings, newest first.
func listRecordings(dir string) ([]json.RawMessage, error) {
	matches, err := filepath.Glob(filepath.Join(dir, "*", "manifest.json"))
	if err != nil {
		return nil, err
	}
	sort.Sort(sort.Reverse(sort.StringSlice(matches)))
	list := []json.RawMessage{}
	for _, m := range matches {
		b, err := os.ReadFile(m)
		if err != nil || !json.Valid(b) {
			continue
		}
		list = append(list, b)
	}
	return list, nil
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func envOr(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

// loadDotEnv sets the variables of a .env file that are not set already.
func loadDotEnv(name string) {
	f, err := os.Open(name)
	if err != nil {
		return
	}
	defer f.Close()
	lines := bufio.NewScanner(f)
	for lines.Scan() {
		line := strings.TrimSpace(lines.Text())
		key, value, ok := strings.Cut(line, "=")
		if !ok || strings.HasPrefix(line, "#") {
			continue
		}
		key = strings.TrimSpace(key)
		if _, set := os.LookupEnv(key); !set {
			_ = os.Setenv(key, strings.Trim(strings.TrimSpace(value), `"'`))
		}
	}
}
