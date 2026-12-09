// Command recipe-call-stats-go-rtc joins a purpleUMe room as a participant
// that only receives, reads the WebRTC statistics of its connection every few
// seconds, and serves round-trip time, packet loss and bitrates on /metrics:
//
//	ROOM=quickstart go run .
//
// It waits until somebody is in the room and leaves when the room is empty, so
// it never keeps a room open by itself. See README.md.
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
	"github.com/purple-computer/purpleume-go-sdk/rtc"
)

type config struct {
	secret, room, identity, resolution string
	every, poll, idle                  time.Duration
	rttWarnMs, lossWarn                float64
}

func main() {
	log.SetFlags(log.Ltime)
	loadDotEnv(".env")
	var c config
	flag.StringVar(&c.room, "room", os.Getenv("ROOM"), "room to watch (default $ROOM)")
	flag.StringVar(&c.identity, "identity", "stats-probe", "identity of the probe; everyone in the room sees it")
	flag.StringVar(&c.resolution, "max-resolution", "720p", "the room's maxResolution, the same as in everyone else's tokens")
	flag.DurationVar(&c.every, "every", 5*time.Second, "how often to read the stats")
	flag.DurationVar(&c.poll, "poll", 5*time.Second, "how often to look whether somebody is in the room")
	flag.DurationVar(&c.idle, "idle", 30*time.Second, "leave after nobody else has been in the room for this long")
	flag.Float64Var(&c.rttWarnMs, "rtt-warn", 300, "log a warning above this round-trip time, in milliseconds")
	flag.Float64Var(&c.lossWarn, "loss-warn", 0.05, "log a warning above this packet loss, 0 to 1")
	flag.Parse()
	c.secret = os.Getenv("PURPLEUME_API_SECRET")
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	p := &probe{room: c.room, rttWarnMs: c.rttWarnMs, lossWarn: c.lossWarn}
	srv := &http.Server{Addr: net.JoinHostPort("", port), Handler: routes(p), ReadHeaderTimeout: 10 * time.Second}
	go func() {
		log.Printf("listening on http://localhost:%s (/metrics, /stats)", port)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatal(err)
		}
	}()
	if err := c.check(); err != nil {
		// Keep answering /healthz so the platform shows the service, and say
		// in the log what is missing.
		log.Print(err)
		<-ctx.Done()
	} else {
		run(ctx, c, p)
	}
	shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = srv.Shutdown(shutdown)
}

func (c config) check() error {
	switch {
	case c.secret == "":
		return errors.New("set PURPLEUME_API_SECRET in .env (see .env.example)")
	case c.room == "":
		return errors.New("set ROOM in .env, or start with -room NAME")
	case c.every < time.Second:
		return errors.New("-every is 1s or more")
	}
	if _, err := purpleume.KeyIDFromSecret(c.secret); err != nil {
		return errors.New("PURPLEUME_API_SECRET is not an API key secret (pum_sk_...)")
	}
	return nil
}

// mintToken mints the probe's token. The grants are written out: a token
// without grants allows everything. The probe receives and does nothing else.
func mintToken(minter *purpleume.TokenMinter, c config) (string, error) {
	no, yes := false, true
	return minter.Mint(purpleume.TokenOptions{
		Room:     c.room,
		Identity: c.identity,
		Name:     "Stats probe",
		TTL:      10 * time.Minute,
		Grants: &purpleume.Grants{
			Publish:   &no,
			Subscribe: &yes,
			Sources:   []purpleume.TrackSource{},
			Message:   &no,
		},
		// The first participant fixes the room's maximum resolution; a token
		// with another one is refused (room_resolution_mismatch).
		MaxResolution: purpleume.Resolution(c.resolution),
	})
}

// run waits for somebody in the room, joins, watches, and does it again for
// the next session of the room.
func run(ctx context.Context, c config, p *probe) {
	client, err := purpleume.NewClient(c.secret)
	if err != nil {
		log.Print(err)
		<-ctx.Done()
		return
	}
	minter := purpleume.NewTokenMinter(c.secret)
	for {
		select {
		case <-ctx.Done():
			return
		case <-time.After(c.poll):
		}
		n, err := othersInRoom(ctx, client, c.room, c.identity)
		if err != nil {
			if ctx.Err() == nil {
				log.Printf("listing participants: %v", err)
			}
			continue
		}
		if n == 0 {
			continue
		}
		if err := session(ctx, c, minter, p); err != nil && ctx.Err() == nil {
			log.Printf("session: %v", err)
			time.Sleep(10 * time.Second)
		}
	}
}

// othersInRoom counts the participants other than the probe. A room that is
// not open is not found.
func othersInRoom(ctx context.Context, client *purpleume.Client, room, self string) (int, error) {
	n := 0
	for p, err := range client.Participants.ListAll(ctx, room, nil) {
		var apiErr *purpleume.APIError
		if errors.As(err, &apiErr) && apiErr.Code == purpleume.CodeNotFound {
			return 0, nil
		}
		if err != nil {
			return 0, err
		}
		if p.Identity != self {
			n++
		}
	}
	return n, nil
}

// session joins the room, reads the stats until everybody else has gone, and leaves.
func session(ctx context.Context, c config, minter *purpleume.TokenMinter, p *probe) error {
	mint := func(context.Context) (string, error) { return mintToken(minter, c) }
	token, err := mint(ctx)
	if err != nil {
		return err
	}
	room, err := rtc.Connect(ctx, token, &rtc.Options{
		GetToken: mint,
		OnEvent: func(r *rtc.Room, ev rtc.Event) {
			switch ev := ev.(type) {
			case rtc.TrackSubscribed:
				log.Printf("receiving %s %s of %s", ev.Publication.Source(), ev.Track.Kind(), ev.Participant.Identity())
				// The stats need packets to flow; nobody reads them here.
				go drain(ev.Track)
			case rtc.Reconnecting:
				log.Printf("reconnecting (attempt %d)", ev.Attempt)
			case rtc.Reconnected:
				log.Print("reconnected: starting the intervals again")
				p.reset()
			case rtc.Disconnected:
				log.Printf("left the room: %s", ev.Reason)
			}
		},
	})
	if err != nil {
		return err
	}
	log.Printf("in room %s as %s", room.Name(), c.identity)
	go p.watch(room, c.every)

	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	emptySince := time.Now()
wait:
	for {
		select {
		case <-ctx.Done():
			break wait
		case <-room.Done():
			break wait
		case <-tick.C:
			if len(room.Participants()) > 0 {
				emptySince = time.Now()
			} else if time.Since(emptySince) >= c.idle {
				log.Printf("nobody else has been in the room for %s", c.idle)
				break wait
			}
		}
	}
	_ = room.Close()
	p.forget()
	if err := room.Err(); err != nil && ctx.Err() == nil {
		return err
	}
	return nil
}

// drain reads a track and throws the media away, until the track ends. A
// track nobody reads drops packets in the SDK, not on the network, so the
// stats are the same either way; reading keeps the buffer empty.
func drain(t *rtc.RemoteTrack) {
	for {
		if _, err := t.ReadRTP(context.Background()); err != nil {
			return
		}
	}
}

func routes(p *probe) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		_, _ = w.Write([]byte("ok\n"))
	})
	mux.HandleFunc("GET /metrics", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
		p.writeMetrics(w)
	})
	// The last interval as JSON, null before the first one.
	mux.HandleFunc("GET /stats", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		_ = json.NewEncoder(w).Encode(map[string]any{"room": p.room, "last": p.latest()})
	})
	return mux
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
