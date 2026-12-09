// Command room-to-rtmp sends one participant of a purpleUMe room to YouTube
// Live, Twitch or any other RTMP ingest, through ffmpeg:
//
//	go run .            then open http://localhost:8080
//
// A producer presses Go live on the page (HOST_PASSCODE). The worker joins
// the room as a participant that only receives, as soon as somebody is in
// it, hands the video and the microphone to ffmpeg, and leaves on Stop or
// when the room is empty. The stream key stays on the server. See README.md.
package main

import (
	"bufio"
	"context"
	"errors"
	"flag"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"strings"
	"syscall"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
	"github.com/purple-computer/purpleume-go-sdk/rtc"
)

func main() {
	log.SetFlags(log.Ltime)
	loadDotEnv(".env")
	var cfg config
	flag.StringVar(&cfg.room, "room", os.Getenv("ROOM"), "room to broadcast (default $ROOM)")
	flag.StringVar(&cfg.stream.watch, "watch", os.Getenv("WATCH"), "identity of the participant to send (default $WATCH); empty: whoever shows video first")
	source := flag.String("source", "camera", "camera or screen")
	flag.StringVar(&cfg.identity, "identity", "broadcast", "identity of the worker in the room; everyone sees it")
	flag.StringVar(&cfg.resolution, "max-resolution", "720p", "the room's maxResolution, the same as in the tokens of everyone else: 720p, 1080p or 2160p")
	flag.StringVar(&cfg.stream.ffmpeg, "ffmpeg", "ffmpeg", "ffmpeg program")
	flag.StringVar(&cfg.stream.encoder, "encoder", "libx264", "H.264 encoder of ffmpeg, for example h264_nvenc")
	flag.StringVar(&cfg.stream.size, "size", "1280x720", "picture size of the broadcast")
	flag.StringVar(&cfg.stream.bitrate, "bitrate", "4500k", "video bitrate of the broadcast")
	flag.DurationVar(&cfg.poll, "poll", 5*time.Second, "how often to look whether somebody is in the room")
	flag.DurationVar(&cfg.idle, "idle", 30*time.Second, "leave after nobody else has been in the room for this long")
	flag.Parse()
	cfg.stream.source = rtc.Source(*source)
	cfg.stream.rtmpURL = os.Getenv("RTMP_URL")
	cfg.secret = os.Getenv("PURPLEUME_API_SECRET")
	cfg.passcode = os.Getenv("HOST_PASSCODE")

	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	s := newService(cfg)
	server := &http.Server{
		Addr:              net.JoinHostPort("", port),
		Handler:           s.routes(),
		ReadHeaderTimeout: 10 * time.Second,
	}
	go func() {
		log.Printf("listening on http://localhost:%s", port)
		if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatal(err)
		}
	}()
	s.run(ctx) // until Ctrl+C or SIGTERM
	shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = server.Shutdown(shutdown)
}

type config struct {
	secret, passcode, room, identity, resolution string
	poll, idle                                   time.Duration
	stream                                       streamConfig
}

// check reports what is missing before the worker can join.
func (c config) check() error {
	switch {
	case c.secret == "":
		return errors.New("set PURPLEUME_API_SECRET in .env (see .env.example)")
	case len(c.passcode) < 12:
		return errors.New("set HOST_PASSCODE to 12 or more characters")
	case c.room == "":
		return errors.New("set ROOM in .env, or start with -room NAME")
	case !strings.HasPrefix(c.stream.rtmpURL, "rtmp://") && !strings.HasPrefix(c.stream.rtmpURL, "rtmps://"):
		return errors.New("set RTMP_URL to rtmp://... or rtmps://..., with the stream key at the end")
	case c.stream.source != rtc.SourceCamera && c.stream.source != rtc.SourceScreen:
		return errors.New("-source is camera or screen")
	}
	if _, err := purpleume.KeyIDFromSecret(c.secret); err != nil {
		return errors.New("PURPLEUME_API_SECRET is not an API key secret (pum_sk_...)")
	}
	if _, err := exec.LookPath(c.stream.ffmpeg); err != nil {
		return errors.New("ffmpeg was not found: install it, or give its path with -ffmpeg")
	}
	return nil
}

// mintToken mints the worker's connection token. The grants are written
// out: a token without grants allows everything. The worker receives; it
// cannot publish or send messages (the On air message comes from the REST
// API).
func mintToken(minter *purpleume.TokenMinter, c config) (string, error) {
	no, yes := false, true
	return minter.Mint(purpleume.TokenOptions{
		Room:     c.room,
		Identity: c.identity,
		Name:     "Broadcast", // shown in everyone's list of participants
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
