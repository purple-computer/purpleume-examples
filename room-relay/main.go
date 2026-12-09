// Command room-relay forwards the speakers of a stage room into one or more
// audience rooms, so that more people can watch than one room holds, and
// each audience room keeps its own participants:
//
//	STAGE_ROOM=townhall-stage AUDIENCE_ROOMS=townhall-a,townhall-b go run .
//
// It waits until somebody is on the stage, joins it as a participant that
// only receives, and enters each audience room once per speaker, publishing
// that speaker's tracks. It serves a page to try it at http://localhost:8080.
// See README.md.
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
	"slices"
	"strings"
	"syscall"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
	"github.com/purple-computer/purpleume-go-sdk/rtc"
)

type config struct {
	secret     string
	stage      string
	audience   []string
	sources    []purpleume.TrackSource
	resolution purpleume.Resolution
	idle, poll time.Duration
	// The page's passcodes: SPEAKER_PASSCODE opens the stage, AUDIENCE_PASSCODE the audience rooms.
	speakerPasscode, audiencePasscode string
}

func loadConfig() (config, error) {
	c := config{
		secret:           os.Getenv("PURPLEUME_API_SECRET"),
		stage:            os.Getenv("STAGE_ROOM"),
		resolution:       purpleume.Resolution(envOr("MAX_RESOLUTION", "720p")),
		idle:             30 * time.Second,
		poll:             5 * time.Second,
		speakerPasscode:  os.Getenv("SPEAKER_PASSCODE"),
		audiencePasscode: os.Getenv("AUDIENCE_PASSCODE"),
	}
	for _, r := range strings.Split(os.Getenv("AUDIENCE_ROOMS"), ",") {
		if r = strings.TrimSpace(r); r != "" && !slices.Contains(c.audience, r) {
			c.audience = append(c.audience, r)
		}
	}
	for _, s := range strings.Split(envOr("RELAY_SOURCES", "camera,microphone,screen"), ",") {
		switch s = strings.TrimSpace(s); s {
		case "camera", "microphone", "screen":
			c.sources = append(c.sources, purpleume.TrackSource(s))
		case "":
		default:
			return c, errors.New("RELAY_SOURCES: camera, microphone and screen, separated by commas")
		}
	}
	switch {
	case c.secret == "":
		return c, errors.New("set PURPLEUME_API_SECRET (see .env.example)")
	case c.stage == "":
		return c, errors.New("set STAGE_ROOM to the room of the speakers")
	case len(c.audience) == 0:
		return c, errors.New("set AUDIENCE_ROOMS to one or more room names, separated by commas")
	case slices.Contains(c.audience, c.stage):
		return c, errors.New("the stage cannot be one of the audience rooms")
	case len(c.sources) == 0:
		return c, errors.New("RELAY_SOURCES is empty")
	}
	if _, err := purpleume.KeyIDFromSecret(c.secret); err != nil {
		return c, errors.New("PURPLEUME_API_SECRET is not an API key secret (pum_sk_...)")
	}
	return c, nil
}

func main() {
	log.SetFlags(log.Ltime)
	loadDotEnv(".env")
	cfg, cfgErr := loadConfig()
	port := envOr("PORT", "8080")

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	srv := &server{cfg: cfg, minter: purpleume.NewTokenMinter(cfg.secret), state: "waiting"}
	if cfgErr != nil {
		// Keep serving /healthz and /status, which say what is missing.
		srv.set("not_configured", cfgErr)
	}
	httpServer := &http.Server{Addr: net.JoinHostPort("", port), Handler: srv.routes(), ReadHeaderTimeout: 10 * time.Second}
	go func() {
		log.Printf("listening on http://localhost:%s", port)
		if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatal(err)
		}
	}()
	if cfgErr == nil {
		run(ctx, cfg, srv)
	} else {
		<-ctx.Done()
	}
	shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = httpServer.Shutdown(shutdown)
}

// run looks every poll interval whether somebody is on the stage, through
// the REST API, and relays while somebody is. The relay never opens the
// stage by itself: a room it kept open would count its minutes.
func run(ctx context.Context, cfg config, srv *server) {
	client, err := purpleume.NewClient(cfg.secret)
	if err != nil {
		srv.set("not_configured", err)
		<-ctx.Done()
		return
	}
	r := &relay{cfg: cfg, minter: purpleume.NewTokenMinter(cfg.secret)}
	wait := time.Duration(0)
	for {
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
		wait = cfg.poll
		n, err := onStage(ctx, client, cfg.stage)
		switch {
		case ctx.Err() != nil:
			return
		case err != nil:
			srv.set("error", err)
			wait = retryAfter(err, cfg.poll)
			continue
		case n == 0:
			srv.set("waiting", nil)
			continue
		}
		srv.set("relaying", nil)
		if err := r.session(ctx); err != nil && ctx.Err() == nil {
			srv.set("error", err)
			wait = retryAfter(err, cfg.poll)
		}
	}
}

// onStage counts the participants of the stage other than the relay. A room
// that is not open is not found.
func onStage(ctx context.Context, client *purpleume.Client, room string) (int, error) {
	n := 0
	for p, err := range client.Participants.ListAll(ctx, room, nil) {
		var apiErr *purpleume.APIError
		if errors.As(err, &apiErr) && apiErr.Code == purpleume.CodeNotFound {
			return 0, nil
		}
		if err != nil {
			return 0, err
		}
		if p.Identity != relayIdentity {
			n++
		}
	}
	return n, nil
}

// retryAfter is how long to wait after an error: what the server asked for,
// a minute for errors that do not go away by themselves, else the usual.
func retryAfter(err error, usual time.Duration) time.Duration {
	var apiErr *purpleume.APIError
	if errors.As(err, &apiErr) {
		switch {
		case apiErr.RetryAfter > 0:
			return apiErr.RetryAfter
		case apiErr.Code == purpleume.CodeUnauthorized, apiErr.Code == purpleume.CodeForbidden:
			return time.Minute
		}
	}
	var rtcErr *rtc.Error
	if errors.As(err, &rtcErr) {
		switch {
		case rtcErr.RetryAfter > 0:
			return rtcErr.RetryAfter
		case rtcErr.Code == rtc.CodeUnauthorized, rtcErr.Code == rtc.CodeInvalidToken, rtcErr.Code == rtc.CodeForbidden,
			rtcErr.Code == rtc.CodeLimitExceeded:
			return time.Minute
		}
	}
	return max(usual, 10*time.Second)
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
