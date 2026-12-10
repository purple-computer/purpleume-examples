// Command server is the backend of the Flutter active speaker recipe. It
// signs the apps' connection tokens, joins each room as a listener (the Go
// SDK's rtc package), decides who is speaking from their microphones, and
// pushes the speakers to the apps over a WebSocket:
//
//	POST /api/token  a connection token for the app
//	GET  /ws?room=   the room's speakers, whenever they change
//	GET  /healthz    200
//
// See ../README.md.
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
	"strconv"
	"strings"
	"syscall"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
)

type service struct {
	secret, passcode string
	minter           *purpleume.TokenMinter
	meters           *meters
}

func main() {
	log.SetFlags(log.Ltime)
	loadDotEnv(".env")
	port := os.Getenv("PORT")
	if port == "" {
		port = "3001"
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	s, err := newService(ctx, os.Getenv)
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		_, _ = w.Write([]byte("ok\n"))
	})
	if err != nil {
		// Keep answering /healthz so the platform shows the service, and say
		// in the log and in the answers what is missing.
		log.Print(err)
		mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		})
	} else {
		mux.HandleFunc("POST /api/token", s.handleToken)
		mux.HandleFunc("GET /ws", s.handleWS)
	}
	srv := &http.Server{Addr: net.JoinHostPort("", port), Handler: mux, ReadHeaderTimeout: 10 * time.Second}
	go func() {
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = srv.Shutdown(shutdown)
	}()
	log.Printf("listening on http://localhost:%s", port)
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}

// newService reads the settings. getenv is os.Getenv, or a map in the tests.
func newService(ctx context.Context, getenv func(string) string) (*service, error) {
	secret, passcode := getenv("PURPLEUME_API_SECRET"), getenv("CALL_PASSCODE")
	if _, err := purpleume.KeyIDFromSecret(secret); err != nil {
		return nil, errors.New("set PURPLEUME_API_SECRET to an API key secret (pum_sk_...), see .env.example")
	}
	if len(passcode) < 12 {
		return nil, errors.New("set CALL_PASSCODE to at least 12 characters, see .env.example")
	}
	threshold := 16.0
	if v := getenv("SPEAKING_KBPS"); v != "" {
		f, err := strconv.ParseFloat(v, 64)
		if err != nil || f <= 0 {
			return nil, errors.New("SPEAKING_KBPS is a number above 0")
		}
		threshold = f
	}
	minter := purpleume.NewTokenMinter(secret)
	return &service{
		secret:   secret,
		passcode: passcode,
		minter:   minter,
		meters:   &meters{ctx: ctx, minter: minter, thresholdKbps: threshold, idle: 30 * time.Second, logLevels: getenv("LOG_LEVELS") == "1", rooms: map[string]*meter{}},
	}, nil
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
