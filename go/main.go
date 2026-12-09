// The whole backend: it serves the page, signs connection tokens and receives webhooks.
package main

import (
	"bufio"
	"context"
	"embed"
	"encoding/json"
	"errors"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
)

// The page: index.html, app.js and style.css, built into the binary.
//
//go:embed public
var public embed.FS

func main() {
	loadDotEnv(".env")
	apiSecret := os.Getenv("PURPLEUME_API_SECRET")
	webhookSecret := os.Getenv("PURPLEUME_WEBHOOK_SECRET")
	port := os.Getenv("PORT")
	if port == "" {
		port = "3000"
	}
	if apiSecret == "" {
		log.Fatal("Set PURPLEUME_API_SECRET in .env (see .env.example).")
	}

	// Tokens are signed locally, without a request to purpleUMe.
	minter := purpleume.NewTokenMinter(apiSecret)
	if minter.KeyID() == "" {
		log.Fatal("PURPLEUME_API_SECRET is not an API key secret (pum_sk_...).")
	}

	mux := http.NewServeMux()

	// purpleume:excerpt start
	mux.HandleFunc("GET /token", func(w http.ResponseWriter, r *http.Request) {
		if !fromThisComputer(r) {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "this example answers this computer only"})
			return
		}
		// Whoever gets a token can join. In your application, check who is
		// signed in here and take the identity from the session, not the URL.
		token, err := minter.Mint(purpleume.TokenOptions{
			Room:     "quickstart",
			Identity: r.URL.Query().Get("identity"),
			TTL:      600 * time.Second, // to join; people already in the call stay connected
			// Written out: a token without grants allows everything.
			Grants: &purpleume.Grants{
				Publish:   purpleume.Ptr(true),
				Subscribe: purpleume.Ptr(true),
				Sources:   []purpleume.TrackSource{purpleume.SourceCamera, purpleume.SourceMicrophone},
				Message:   purpleume.Ptr(false),
			},
		})
		var invalid *purpleume.ValidationError
		switch {
		case errors.As(err, &invalid):
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": invalid.Error()})
		case err != nil:
			log.Printf("mint: %v", err)
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "internal error"})
		default:
			writeJSON(w, http.StatusOK, map[string]string{"token": token})
		}
	})
	// purpleume:excerpt end

	// Deliveries can repeat. This remembers the event ids in memory; in your
	// application, store them in your database (a unique index on the id is enough).
	var (
		mu   sync.Mutex
		seen = map[string]bool{}
	)
	// WebhookHandler reads the raw body, verifies the signature and answers
	// 204, 400 (bad signature) or 500 (handle returned an error) for us.
	webhook := purpleume.WebhookHandler(webhookSecret, func(ctx context.Context, ev *purpleume.Event) error {
		mu.Lock()
		dup := seen[ev.ID]
		seen[ev.ID] = true
		mu.Unlock()
		if !dup {
			logEvent(ev)
		}
		return nil
	}, nil)
	mux.HandleFunc("POST /webhooks/purpleume", func(w http.ResponseWriter, r *http.Request) {
		if webhookSecret == "" {
			log.Print("Set PURPLEUME_WEBHOOK_SECRET in .env (see .env.example).")
		}
		webhook.ServeHTTP(w, r)
	})

	page, _ := fs.Sub(public, "public")
	mux.Handle("GET /", http.FileServerFS(page))

	// Only this computer can reach the server: /token has no sign-in.
	srv := &http.Server{Addr: "127.0.0.1:" + port, Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	log.Printf("Open http://localhost:%s in two tabs", port)
	log.Fatal(srv.ListenAndServe())
}

// /token has no sign-in, so it answers this computer only. A request that came
// through a tunnel or a proxy (ngrok, cloudflared, a reverse proxy) arrives
// from 127.0.0.1 too; these headers give it away.
var proxyHeaders = []string{"Forwarded", "X-Forwarded-For", "X-Forwarded-Host", "X-Real-Ip", "Cf-Connecting-Ip", "True-Client-Ip", "Via"}

func fromThisComputer(r *http.Request) bool {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return false
	}
	if ip := net.ParseIP(host); ip == nil || !ip.IsLoopback() {
		return false
	}
	for _, h := range proxyHeaders {
		if _, ok := r.Header[h]; ok {
			return false
		}
	}
	return true
}

// logEvent must return quickly: a delivery has to be answered within 10
// seconds, so do slow work after responding.
func logEvent(ev *purpleume.Event) {
	switch ev.Type {
	case purpleume.EventParticipantJoined, purpleume.EventParticipantLeft:
		if d, err := ev.ParticipantData(); err == nil {
			log.Printf("%s %s", ev.Type, d.Participant.Identity)
		}
	case purpleume.EventModerationFlagged:
		if d, err := ev.ModerationFlaggedData(); err == nil {
			log.Printf("%s %s %s %s", ev.Type, d.Participant.Identity, d.Category, d.Action)
		}
	case purpleume.EventModerationPaused:
		// The account's moderation stopped: video is not analysed until it resumes.
		if d, err := ev.ModerationPausedData(); err == nil {
			until := "unknown"
			if d.ResumesAt != nil {
				until = d.ResumesAt.UTC().Format(time.RFC3339)
			}
			log.Printf("%s %s, resumes at %s", ev.Type, d.Reason, until)
		}
	case purpleume.EventModerationResumed:
		if d, err := ev.ModerationResumedData(); err == nil {
			log.Printf("%s %s", ev.Type, d.Reason)
		}
	default: // new event types can appear
		log.Print(ev.Type)
	}
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// loadDotEnv sets KEY=value lines of a .env file that are not already set in
// the environment. It skips blank lines and lines that start with #.
func loadDotEnv(name string) {
	f, err := os.Open(name)
	if err != nil {
		return
	}
	defer f.Close()
	s := bufio.NewScanner(f)
	for s.Scan() {
		line := strings.TrimSpace(s.Text())
		key, value, ok := strings.Cut(line, "=")
		if !ok || strings.HasPrefix(line, "#") {
			continue
		}
		key = strings.TrimSpace(key)
		if _, set := os.LookupEnv(key); !set {
			os.Setenv(key, strings.Trim(strings.TrimSpace(value), `"'`))
		}
	}
}
