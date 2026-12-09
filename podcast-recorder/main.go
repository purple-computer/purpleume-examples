// Command podcast-recorder is a remote podcast studio: a call page for a
// host and guests, and a Go participant that records each speaker's
// microphone to an Ogg Opus file of its own when the host presses Record.
//
//	go run .
//
// The host opens http://localhost:8080, types the room and HOST_PASSCODE,
// and sends the guests the invite link the page shows. See README.md.
package main

import (
	"bufio"
	"context"
	"errors"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
)

func main() {
	log.SetFlags(log.Ltime)
	loadDotEnv(".env")
	secret := os.Getenv("PURPLEUME_API_SECRET")
	passcode := os.Getenv("HOST_PASSCODE")
	dir := envOr("RECORDINGS_DIR", "recordings")
	port := envOr("PORT", "8080")
	idle, err := time.ParseDuration(envOr("IDLE", "30s"))
	if err != nil {
		log.Fatal("IDLE is a duration such as 30s or 2m")
	}

	// Without the settings the server still answers /healthz, and the page
	// and the log say what is missing.
	if _, err := purpleume.KeyIDFromSecret(secret); err != nil {
		log.Print("PURPLEUME_API_SECRET is not set to an API key secret (pum_sk_...): see .env.example")
	}
	if len(passcode) < 12 {
		log.Print("HOST_PASSCODE is not set to at least 12 characters: nobody can host (see .env.example)")
		passcode = ""
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		log.Fatal(err)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	s := newService(ctx, secret, passcode, dir, idle)
	server := &http.Server{Addr: net.JoinHostPort("", port), Handler: s.routes(), ReadHeaderTimeout: 10 * time.Second}
	go func() {
		log.Printf("open http://localhost:%s", port)
		if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatal(err)
		}
	}()
	<-ctx.Done()
	// Ctrl+C or SIGTERM: close every file before leaving.
	s.stopAll()
	shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = server.Shutdown(shutdown)
}

func envOr(name, fallback string) string {
	if v := os.Getenv(name); v != "" {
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
