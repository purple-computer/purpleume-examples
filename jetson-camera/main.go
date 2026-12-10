// Command jetson-camera is the server of the Jetson camera: it gives the
// Jetson a token to publish its camera and send detections (behind the
// device key), gives viewers tokens that can watch but not publish (behind a
// passcode), and serves the viewer page.
//
//	go run .
//
// The Jetson itself runs the program in camera/. See README.md.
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

	cfg := config{
		apiSecret:      os.Getenv("PURPLEUME_API_SECRET"),
		deviceKey:      os.Getenv("DEVICE_KEY"),
		viewerPasscode: os.Getenv("VIEWER_PASSCODE"),
		room:           envOr("CAMERA_ROOM", "jetson"),
	}
	a := newApp(cfg, purpleume.NewTokenMinter(cfg.apiSecret))
	if err := a.check(); err != nil {
		log.Printf("%v: the API answers 500 until then.", err)
	}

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
