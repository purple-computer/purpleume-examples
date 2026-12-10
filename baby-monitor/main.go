// Command baby-monitor is the server of a Raspberry Pi baby monitor: it gives
// the Pi in the nursery a token to publish its camera and microphone (behind
// the Pi's device key), gives parents tokens that can watch and listen but not
// publish (behind a passcode), and serves the parents' page.
//
//	go run .
//
// The Pi itself runs device/nursery.sh. See README.md.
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
		parentPasscode: os.Getenv("PARENT_PASSCODE"),
		room:           envOr("NURSERY_ROOM", "nursery"),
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
	log.Printf("Parents' page: http://localhost:%s/", port)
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
