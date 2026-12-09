// Command recorder records the interview rooms of the Django app. It is a
// small HTTP service: the app asks it to record a room (POST /record), it
// joins that room as a participant with the rtc package of the Go SDK, writes
// every track to a file of its own, leaves when everybody else has left, and
// reports the files to the app (POST <APP_URL>/api/recordings).
//
//	go run .
//
// It runs as a service of its own, next to the Django app: a recording lasts
// as long as the interview. See ../README.md.
package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"syscall"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
	"github.com/purple-computer/purpleume-go-sdk/rtc"
)

// The recorder's identity in every room. The app hides it from the tiles and
// shows "Recording" to everyone while it is there.
const identity = "recorder"

var roomName = regexp.MustCompile(`^interview-[0-9a-f]{10}$`)

type config struct {
	apiSecret      string        // PURPLEUME_API_SECRET: the recorder mints its own token
	recorderSecret string        // RECORDER_SECRET: shared with the app, both directions
	appURL         string        // APP_URL: where to report the files
	dir            string        // RECORDINGS_DIR: one folder per room under it
	idle           time.Duration // leave after nobody else has been in the room this long
}

func main() {
	log.SetFlags(log.Ltime)
	loadDotEnv(".env")
	cfg := config{
		apiSecret:      os.Getenv("PURPLEUME_API_SECRET"),
		recorderSecret: os.Getenv("RECORDER_SECRET"),
		appURL:         strings.TrimRight(os.Getenv("APP_URL"), "/"),
		dir:            envOr("RECORDINGS_DIR", "recordings"),
		idle:           30 * time.Second,
	}
	if cfg.apiSecret == "" || len(cfg.recorderSecret) < 16 {
		log.Print("set PURPLEUME_API_SECRET and RECORDER_SECRET (16 or more characters): POST /record answers 503 until then")
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	s := newServer(ctx, cfg, func(ctx context.Context, room, dir string) ([]string, error) {
		return recordRoom(ctx, cfg, room, dir)
	})
	addr := ":" + envOr("PORT", "8080")
	srv := &http.Server{Addr: addr, Handler: s.routes(), ReadHeaderTimeout: 10 * time.Second}
	go func() {
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = srv.Shutdown(shutdown)
	}()
	log.Printf("recorder listening on %s", addr)
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
	s.wait() // recordings close their files and report before the program ends
}

// server takes record requests and runs one recording per room.
type server struct {
	ctx    context.Context
	cfg    config
	record func(ctx context.Context, room, dir string) ([]string, error)
	report func(room string, files []string, err error)

	mu     sync.Mutex
	active map[string]bool
	wg     sync.WaitGroup
}

func newServer(ctx context.Context, cfg config, record func(ctx context.Context, room, dir string) ([]string, error)) *server {
	s := &server{ctx: ctx, cfg: cfg, record: record, active: map[string]bool{}}
	s.report = s.postReport
	return s
}

func (s *server) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("content-type", "text/plain")
		_, _ = w.Write([]byte("ok"))
	})
	mux.HandleFunc("POST /record", s.handleRecord)
	return mux
}

func (s *server) handleRecord(w http.ResponseWriter, r *http.Request) {
	if s.cfg.apiSecret == "" || len(s.cfg.recorderSecret) < 16 {
		http.Error(w, "the recorder is not configured", http.StatusServiceUnavailable)
		return
	}
	given := []byte(r.Header.Get("Authorization"))
	if subtle.ConstantTimeCompare(given, []byte("Bearer "+s.cfg.recorderSecret)) != 1 {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	var body struct {
		Room string `json:"room"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&body); err != nil || !roomName.MatchString(body.Room) {
		http.Error(w, "room: interview-<10 hex digits>", http.StatusBadRequest)
		return
	}
	s.mu.Lock()
	if s.active[body.Room] {
		s.mu.Unlock()
		http.Error(w, "already recording this room", http.StatusConflict)
		return
	}
	s.active[body.Room] = true
	s.mu.Unlock()

	s.wg.Add(1)
	go func() {
		defer s.wg.Done()
		defer func() {
			s.mu.Lock()
			delete(s.active, body.Room)
			s.mu.Unlock()
		}()
		files, err := s.record(s.ctx, body.Room, filepath.Join(s.cfg.dir, body.Room))
		if err != nil {
			log.Printf("%s: %v", body.Room, err)
		}
		s.report(body.Room, files, err)
	}()
	w.Header().Set("content-type", "application/json")
	w.WriteHeader(http.StatusAccepted)
	_, _ = fmt.Fprintf(w, `{"room":%q,"state":"starting"}`, body.Room)
}

func (s *server) wait() { s.wg.Wait() }

// postReport tells the app which files the recording wrote. A few attempts:
// the app may be redeploying.
func (s *server) postReport(room string, files []string, recErr error) {
	if s.cfg.appURL == "" {
		log.Printf("%s: APP_URL is not set, the files are not reported: %v", room, files)
		return
	}
	report := map[string]any{"room": room, "files": files}
	if recErr != nil {
		report["error"] = recErr.Error()
	}
	body, _ := json.Marshal(report)
	for attempt := 1; attempt <= 3; attempt++ {
		req, _ := http.NewRequest(http.MethodPost, s.cfg.appURL+"/api/recordings", bytes.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+s.cfg.recorderSecret)
		req.Header.Set("Content-Type", "application/json")
		res, err := http.DefaultClient.Do(req)
		if err == nil {
			res.Body.Close()
			if res.StatusCode < 300 {
				log.Printf("%s: reported %d files", room, len(files))
				return
			}
			err = fmt.Errorf("the app answered %d", res.StatusCode)
		}
		log.Printf("%s: report attempt %d: %v", room, attempt, err)
		time.Sleep(time.Duration(attempt) * 2 * time.Second)
	}
}

// recordRoom joins the room, writes each track it receives to a file in dir,
// and returns when everybody else has left (or ctx ends). It returns the
// names of the files it wrote.
func recordRoom(ctx context.Context, cfg config, roomName, dir string) ([]string, error) {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	minter := purpleume.NewTokenMinter(cfg.apiSecret)
	no, yes := false, true
	mint := func(context.Context) (string, error) {
		return minter.Mint(purpleume.TokenOptions{
			Room:     roomName,
			Identity: identity,
			Name:     "Recorder",
			TTL:      600 * time.Second,
			// Written out: a token without grants allows everything. The
			// recorder receives every track; it publishes nothing and sends
			// no messages, so it adds nothing to the call.
			Grants: &purpleume.Grants{Publish: &no, Subscribe: &yes, Sources: []purpleume.TrackSource{}, Message: &no},
		})
	}
	token, err := mint(ctx)
	if err != nil {
		return nil, err
	}
	var files sync.WaitGroup
	start := time.Now() // every file counts from here, so they line up
	room, err := rtc.Connect(ctx, token, &rtc.Options{
		GetToken: mint, // a fresh token when the SDK reconnects
		OnEvent: func(room *rtc.Room, ev rtc.Event) {
			if ev, ok := ev.(rtc.TrackSubscribed); ok {
				if ev.Track.Kind() == rtc.KindVideo {
					_ = ev.Publication.SetQuality(rtc.QualityHigh) // the largest simulcast layer
				}
				files.Add(1)
				go func() {
					defer files.Done()
					if err := recordTrack(dir, ev, start); err != nil {
						log.Printf("%s: %v", describeTrack(ev.Participant, ev.Publication), err)
					}
				}()
			}
		},
	})
	if err != nil {
		return nil, err
	}
	log.Printf("recording %s into %s", roomName, dir)

	// The recorder is a participant: while it stays, the room stays open and
	// its minutes count. Leave once everybody else has gone.
	tick := time.NewTicker(2 * time.Second)
	defer tick.Stop()
	emptySince := time.Now()
wait:
	for {
		select {
		case <-ctx.Done():
			break wait
		case <-room.Done():
			break wait
		case <-tick.C:
			if len(room.Participants()) > 0 {
				emptySince = time.Now()
			} else if time.Since(emptySince) >= cfg.idle {
				break wait
			}
		}
	}
	_ = room.Close() // ends every track, so each recordTrack closes its file
	files.Wait()
	names, listErr := listFiles(dir)
	if roomErr := room.Err(); roomErr != nil {
		return names, roomErr
	}
	return names, listErr
}

func listFiles(dir string) ([]string, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	names := []string{}
	for _, e := range entries {
		if !e.IsDir() && strings.HasSuffix(e.Name(), ".mkv") {
			names = append(names, e.Name())
		}
	}
	sort.Strings(names)
	return names, nil
}

func describeTrack(p *rtc.Participant, pub *rtc.Publication) string {
	return p.Identity() + " " + string(pub.Source()) + " " + string(pub.Kind())
}

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

// loadDotEnv sets the variables of a .env file that are not set already.
// A missing file is fine: the variables can come from the environment.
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
