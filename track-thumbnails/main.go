// Command track-thumbnails keeps a JPEG thumbnail of every live room whose
// name starts with ROOM_PREFIX, for a lobby page:
//
//	ROOM_PREFIX=quickstart go run .     then open http://localhost:8080
//
// A Go participant joins each room that has somebody in it, receives one
// video (screen share first, then a camera) at its smallest layer, and
// decodes a keyframe with ffmpeg every few seconds. See README.md.
package main

import (
	"bufio"
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"regexp"
	"strings"
	"syscall"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
)

//go:embed index.html
var indexPage []byte

type config struct {
	secret, prefix, resolution, dir, ffmpeg, port string
	every                                         time.Duration
	width                                         int
}

func readConfig() config {
	c := config{
		secret:     os.Getenv("PURPLEUME_API_SECRET"),
		prefix:     os.Getenv("ROOM_PREFIX"),
		resolution: envOr("MAX_RESOLUTION", "720p"),
		dir:        envOr("THUMB_DIR", "thumbnails"),
		ffmpeg:     envOr("FFMPEG", "ffmpeg"),
		port:       envOr("PORT", "8080"),
		every:      10 * time.Second,
		width:      320,
	}
	if d, err := time.ParseDuration(os.Getenv("THUMB_EVERY")); err == nil && d > 0 {
		c.every = d
	}
	return c
}

func (c config) check() error {
	switch {
	case c.secret == "":
		return errors.New("set PURPLEUME_API_SECRET in .env (see .env.example)")
	case c.prefix == "":
		// Every room in the project would get an extra participant.
		return errors.New("set ROOM_PREFIX in .env: only rooms whose name starts with it are watched")
	case c.every < 2*time.Second:
		return errors.New("THUMB_EVERY is 2s or more")
	}
	switch c.resolution {
	case "720p", "1080p", "2160p":
	default:
		return errors.New("MAX_RESOLUTION is 720p, 1080p or 2160p: an audio-only room has no video")
	}
	if _, err := purpleume.KeyIDFromSecret(c.secret); err != nil {
		return errors.New("PURPLEUME_API_SECRET is not an API key secret (pum_sk_...)")
	}
	if _, err := exec.LookPath(c.ffmpeg); err != nil {
		return errors.New("ffmpeg was not found: install it, or give its path in FFMPEG")
	}
	return nil
}

func main() {
	log.SetFlags(log.Ltime)
	loadDotEnv(".env")
	c := readConfig()
	t, err := newThumbs(c.dir)
	if err != nil {
		log.Fatal(err)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	srv := &http.Server{Addr: net.JoinHostPort("", c.port), Handler: routes(t), ReadHeaderTimeout: 10 * time.Second}
	go func() {
		log.Printf("listening on http://localhost:%s", c.port)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatal(err)
		}
	}()
	if err := c.check(); err != nil {
		// Keep answering /healthz so the platform shows the service, and say
		// in the log what is missing.
		log.Print(err)
		<-ctx.Done()
	} else {
		client, err := purpleume.NewClient(c.secret)
		if err != nil {
			log.Fatal(err)
		}
		s := &service{client: client, minter: purpleume.NewTokenMinter(c.secret), prefix: c.prefix, identity: "thumb-bot",
			resolution: c.resolution, every: c.every, poll: 15 * time.Second, idle: 20 * time.Second,
			decode: ffmpegDecoder(c.ffmpeg, c.width), thumbs: t, watching: map[string]bool{}}
		log.Printf("watching rooms that start with %q", c.prefix)
		s.run(ctx)
	}
	shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = srv.Shutdown(shutdown)
}

var thumbFile = regexp.MustCompile(`^[A-Za-z0-9_-]{1,100}\.jpg$`)

func routes(t *thumbs) http.Handler {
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
	mux.HandleFunc("GET /api/rooms", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		_ = json.NewEncoder(w).Encode(map[string]any{"rooms": t.list()})
	})
	// Only thumbnail files; the page adds ?t=<updated> so browsers fetch a new
	// one, and a CDN may keep each address for a while.
	mux.HandleFunc("GET /thumbnails/{file}", func(w http.ResponseWriter, r *http.Request) {
		file := r.PathValue("file")
		if !thumbFile.MatchString(file) {
			http.NotFound(w, r)
			return
		}
		b, err := os.ReadFile(filepath.Join(t.dir, file))
		if err != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "image/jpeg")
		w.Header().Set("Cache-Control", "public, max-age=60")
		_, _ = w.Write(b)
	})
	return mux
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
