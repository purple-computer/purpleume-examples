package main

import (
	_ "embed"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

//go:embed index.html
var indexPage []byte

// hlsFile is the name of a playlist or a segment that ffmpeg writes. Nothing
// else in the directory is served.
var hlsFile = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}\.(m3u8|ts)$`)

// routes serves the page, the stream, and the state of the service.
func (s *service) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		// The process is up and serving. Whether it is in the room is in /status.
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		_, _ = w.Write([]byte("ok\n"))
	})
	mux.HandleFunc("GET /status", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Access-Control-Allow-Origin", "*")
		_ = json.NewEncoder(w).Encode(s.status())
	})
	mux.HandleFunc("GET /hls/{name}", s.serveHLS)
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache")
		_, _ = w.Write(indexPage)
	})
	return mux
}

// serveHLS serves the playlist and the segments. A CDN in front of this
// program keeps the playlist for a second at most and the segments for a
// minute: their names never repeat, but a segment of a video that moderation
// flagged should not stay around for long.
func (s *service) serveHLS(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	if !hlsFile.MatchString(name) {
		http.NotFound(w, r)
		return
	}
	f, err := os.Open(filepath.Join(s.cfg.stream.dir, name))
	if err != nil {
		w.Header().Set("Cache-Control", "no-store")
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() {
		http.NotFound(w, r)
		return
	}
	h := w.Header()
	h.Set("Access-Control-Allow-Origin", "*") // players on other origins
	if strings.HasSuffix(name, ".m3u8") {
		h.Set("Content-Type", "application/vnd.apple.mpegurl")
		h.Set("Cache-Control", "public, max-age=1")
	} else {
		h.Set("Content-Type", "video/mp2t")
		h.Set("Cache-Control", "public, max-age=60")
	}
	http.ServeContent(w, r, name, info.ModTime(), f)
}
