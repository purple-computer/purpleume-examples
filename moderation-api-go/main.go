// A small HTTP server that staff tools call to read and change purpleUMe's
// moderation settings, list incidents, and remove or ban a participant.
//
//	PURPLEUME_API_SECRET=pum_sk_... ADMIN_PASSCODE=... go run .
package main

import (
	"bufio"
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
)

func main() {
	loadDotEnv(".env")
	log := slog.New(slog.NewJSONHandler(os.Stdout, nil))

	s := &server{passcode: os.Getenv("ADMIN_PASSCODE"), log: log}
	if secret := os.Getenv("PURPLEUME_API_SECRET"); secret != "" {
		// The REST client with the API key secret. It never leaves this server.
		c, err := purpleume.NewClient(secret)
		if err != nil {
			log.Error("PURPLEUME_API_SECRET is not an API key secret (pum_sk_...)")
			os.Exit(1)
		}
		s.client = c
	} else {
		log.Warn("PURPLEUME_API_SECRET is not set: every route but /healthz answers 500")
	}
	if len(s.passcode) < 12 {
		log.Warn("ADMIN_PASSCODE is not set or shorter than 12 characters: every route but /healthz answers 500")
	}

	port := os.Getenv("PORT")
	if port == "" {
		port = "3000"
	}
	srv := &http.Server{
		Addr:              ":" + port,
		Handler:           s.routes(),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      60 * time.Second,
	}

	// Finish the requests in progress on SIGTERM (a deploy) or Ctrl+C.
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go func() {
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = srv.Shutdown(shutdown)
	}()
	log.Info("listening", "port", port)
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Error("server stopped", "err", err)
		os.Exit(1)
	}
}

// loadDotEnv sets the variables of a .env file that are not set already. On a
// host, set them in its environment instead.
func loadDotEnv(path string) {
	f, err := os.Open(path)
	if err != nil {
		return
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		key, value, ok := strings.Cut(line, "=")
		if !ok || strings.HasPrefix(line, "#") {
			continue
		}
		key, value = strings.TrimSpace(key), strings.Trim(strings.TrimSpace(value), `"'`)
		if _, set := os.LookupEnv(key); !set {
			os.Setenv(key, value)
		}
	}
}
