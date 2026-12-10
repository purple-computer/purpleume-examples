// Command raspberry-pi-camera is the server of the Raspberry Pi cameras: it
// gives each Pi a token for its own room (behind the Pi's device key), gives
// viewers tokens that can watch but not publish (behind a passcode), keeps
// track of which Pis are streaming from webhooks, and serves the viewer page.
//
//	go run .
//
// The Pi itself runs device/pi-camera.sh. See README.md.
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

	devices, err := parseDeviceKeys(os.Getenv("DEVICE_KEYS"))
	if err != nil {
		log.Fatal(err)
	}
	cfg := config{
		apiSecret:      os.Getenv("PURPLEUME_API_SECRET"),
		webhookSecret:  os.Getenv("PURPLEUME_WEBHOOK_SECRET"),
		viewerPasscode: os.Getenv("VIEWER_PASSCODE"),
		devices:        devices,
		roomPrefix:     envOr("ROOM_PREFIX", "cam-"),
	}
	if cfg.apiSecret == "" || len(cfg.viewerPasscode) < 12 || len(devices) == 0 {
		log.Print("Set PURPLEUME_API_SECRET, VIEWER_PASSCODE (12 characters or more) and DEVICE_KEYS: the API answers 500 until then.")
	}
	if cfg.webhookSecret == "" {
		log.Print("Set PURPLEUME_WEBHOOK_SECRET to see which cameras are streaming (webhooks answer 500 until then).")
	}
	a := newApp(cfg, purpleume.NewTokenMinter(cfg.apiSecret))

	port := envOr("PORT", "3000")
	srv := &http.Server{Addr: net.JoinHostPort("", port), Handler: a.routes(), ReadHeaderTimeout: 10 * time.Second}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go func() {
		<-ctx.Done()
		shut, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = srv.Shutdown(shut)
	}()
	log.Printf("Viewer page: http://localhost:%s/", port)
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}

func envOr(name, fallback string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}
	return fallback
}

// loadDotEnv sets the variables of a .env file that are not set already.
func loadDotEnv(path string) {
	f, err := os.Open(path)
	if err != nil {
		return
	}
	defer f.Close()
	s := bufio.NewScanner(f)
	for s.Scan() {
		line := strings.TrimSpace(s.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		k, v, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		k = strings.TrimSpace(k)
		if _, set := os.LookupEnv(k); !set {
			_ = os.Setenv(k, strings.Trim(strings.TrimSpace(v), `"'`))
		}
	}
}
