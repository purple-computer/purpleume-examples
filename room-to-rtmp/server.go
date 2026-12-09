package main

import (
	"crypto/sha256"
	"crypto/subtle"
	_ "embed"
	"encoding/json"
	"net/http"
	"strings"
)

//go:embed index.html
var indexPage []byte

// routes serves the producer page, the broadcast API and the health check.
func (s *service) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		// The process is up and serving. Whether it is on air is in /api/broadcast.
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		_, _ = w.Write([]byte("ok\n"))
	})
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache")
		_, _ = w.Write(indexPage)
	})
	producer := func(h http.HandlerFunc) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			if st := s.status(); st.State == stateNotConfigured {
				writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": st.Error})
				return
			}
			if !passcodeOK(r.Header.Get("Authorization"), s.cfg.passcode) {
				writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "wrong passcode"})
				return
			}
			h(w, r)
		}
	}
	mux.HandleFunc("GET /api/broadcast", producer(func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, s.status())
	}))
	// {"live": true} is Go live, {"live": false} is Stop.
	mux.HandleFunc("POST /api/broadcast", producer(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Live *bool `json:"live"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&body); err != nil || body.Live == nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": `send {"live": true} or {"live": false}`})
			return
		}
		s.setLive(*body.Live)
		writeJSON(w, http.StatusOK, s.status())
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

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
