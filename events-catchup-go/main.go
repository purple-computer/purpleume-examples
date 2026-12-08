// Catches up on purpleUMe events that the webhook endpoint missed: reads
// GET /v1/events from where it stopped, and handles each event once, whether
// it arrived by webhook or by the catch-up.
//
//	go run .                       serve, catch up now and every POLL_INTERVAL
//	go run . -once                 catch up once and exit (for cron)
//	go run . -once -since 2026-12-01T00:00:00Z
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"flag"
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
	once := flag.Bool("once", false, "catch up once and exit")
	sinceFlag := flag.String("since", "", "read events created at or after this time (RFC 3339) instead of where the last run stopped")
	flag.Parse()

	loadDotEnv(".env")
	log := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	cfg, err := readConfig(*sinceFlag)
	if err != nil {
		log.Error(err.Error())
		os.Exit(1)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	if cfg.secret == "" {
		if *once {
			log.Error("set PURPLEUME_API_SECRET (see .env.example)")
			os.Exit(1)
		}
		// Keep answering /healthz so that the platform shows the service,
		// and say in the log what is missing.
		log.Warn("PURPLEUME_API_SECRET is not set: nothing is read until it is")
		serve(ctx, log, cfg.port, healthOnly())
		return
	}
	client, err := purpleume.NewClient(cfg.secret)
	if err != nil {
		log.Error("PURPLEUME_API_SECRET is not an API key secret (pum_sk_...)")
		os.Exit(1)
	}
	st, err := openStore(cfg.stateFile)
	if err != nil {
		log.Error("cannot read the state file", "file", cfg.stateFile, "err", err)
		os.Exit(1)
	}
	handle := func(ctx context.Context, ev *purpleume.Event, source string) error {
		return handleEvent(ctx, log, ev, source)
	}
	c := &catchUp{events: client.Events, store: st, handle: handle, lookback: cfg.lookback, firstRun: 24 * time.Hour, now: time.Now}

	if *once {
		r, err := c.run(ctx, cfg.since)
		logResult(log, r, err)
		if err != nil {
			os.Exit(1)
		}
		return
	}

	// Catch up now, then every interval, until SIGTERM.
	go func() {
		since := cfg.since
		for {
			r, err := c.run(ctx, since)
			logResult(log, r, err)
			since = time.Time{}
			select {
			case <-ctx.Done():
				return
			case <-time.After(cfg.interval):
			}
		}
	}()
	serve(ctx, log, cfg.port, routes(c, cfg.webhookSecret))
	// Whatever a webhook handled after the last catch-up.
	if err := st.save(); err != nil {
		log.Error("cannot save the state file", "err", err)
	}
}

type config struct {
	secret, webhookSecret, stateFile, port string
	interval, lookback                     time.Duration
	since                                  time.Time
}

func readConfig(sinceFlag string) (config, error) {
	c := config{
		secret:        os.Getenv("PURPLEUME_API_SECRET"),
		webhookSecret: os.Getenv("PURPLEUME_WEBHOOK_SECRET"),
		stateFile:     envOr("STATE_FILE", "state.json"),
		port:          envOr("PORT", "3000"),
	}
	var err error
	if c.interval, err = time.ParseDuration(envOr("POLL_INTERVAL", "1m")); err != nil || c.interval < 10*time.Second {
		return c, errors.New("POLL_INTERVAL is a duration of 10s or more, for example 1m")
	}
	if c.lookback, err = time.ParseDuration(envOr("LOOKBACK", "10m")); err != nil || c.lookback < 0 {
		return c, errors.New("LOOKBACK is a duration, for example 10m")
	}
	if sinceFlag != "" {
		if c.since, err = time.Parse(time.RFC3339, sinceFlag); err != nil {
			return c, errors.New("-since is a time in RFC 3339, for example 2026-12-01T00:00:00Z")
		}
	}
	return c, nil
}

// routes: GET /healthz, GET /status, and POST /webhooks/purpleume when a
// webhook signing secret is set.
func routes(c *catchUp, webhookSecret string) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, map[string]bool{"ok": true})
	})
	// Counts and times only: no room names or identities.
	mux.HandleFunc("GET /status", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, map[string]any{
			"caughtUpTo":      unixTime(c.store.caughtUp()),
			"remembered":      c.store.seenCount(),
			"lastCatchUp":     c.lastResult(),
			"nextCatchUpFrom": c.from(),
			"webhook":         webhookSecret != "",
		})
	})
	if webhookSecret != "" {
		// The SDK's handler reads the raw body, verifies the signature (400
		// when it does not match) and answers 204, or 500 when handle fails
		// so that purpleUMe retries.
		mux.Handle("POST /webhooks/purpleume", purpleume.WebhookHandler(webhookSecret, func(ctx context.Context, ev *purpleume.Event) error {
			_, err := c.store.handleOnce(ctx, ev, func(ctx context.Context, ev *purpleume.Event) error {
				return c.handle(ctx, ev, "webhook")
			})
			return err
		}, nil))
	}
	return mux
}

func healthOnly() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { writeJSON(w, map[string]bool{"ok": true}) })
	return mux
}

// serve listens on PORT until ctx ends, then lets the requests in progress finish.
func serve(ctx context.Context, log *slog.Logger, port string, h http.Handler) {
	srv := &http.Server{Addr: ":" + port, Handler: h, ReadHeaderTimeout: 10 * time.Second, ReadTimeout: 30 * time.Second, WriteTimeout: 30 * time.Second}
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

func logResult(log *slog.Logger, r result, err error) {
	if err != nil {
		log.Error("catch-up failed", "since", r.Since, "pages", r.Pages, "listed", r.Listed, "handled", r.Handled, "err", err)
		return
	}
	log.Info("catch-up", "since", r.Since, "pages", r.Pages, "listed", r.Listed, "handled", r.Handled, "before", r.Listed-r.Handled)
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(v)
}

func envOr(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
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
