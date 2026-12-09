// Command hls-to-r2 turns one participant of a purpleUMe room into an HLS
// stream and uploads it to a Cloudflare R2 bucket, from where players read
// it through Cloudflare's cache:
//
//	ROOM=stage go run .
//
// It waits until somebody is in the room, joins as a participant that only
// receives, hands the video and the microphone to ffmpeg, uploads every
// segment and the playlist, and leaves when the room is empty. The playlist
// is then closed and stays in the bucket as the recording. See README.md.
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
	flag.StringVar(&cfg.room, "room", os.Getenv("ROOM"), "room to stream (default $ROOM)")
	flag.StringVar(&cfg.stream.watch, "watch", os.Getenv("WATCH"), "identity of the participant to stream (default $WATCH); empty: whoever shows video first")
	source := flag.String("source", "camera", "camera or screen")
	flag.StringVar(&cfg.identity, "identity", "hls", "identity of the converter in the room; everyone sees it")
	flag.StringVar(&cfg.resolution, "max-resolution", "720p", "the room's maxResolution, the same as in the tokens of everyone else: audio is of no use here, 720p, 1080p or 2160p")
	flag.StringVar(&cfg.stream.dir, "dir", "work", "working directory: ffmpeg writes here, the program uploads and deletes")
	flag.StringVar(&cfg.prefix, "prefix", "live", "first part of the keys in the bucket: <prefix>/<room>/<session>/")
	flag.StringVar(&cfg.stream.ffmpeg, "ffmpeg", "ffmpeg", "ffmpeg program")
	flag.StringVar(&cfg.stream.encoder, "encoder", "libx264", "H.264 encoder of ffmpeg, for example h264_nvenc")
	flag.StringVar(&cfg.stream.size, "size", "1280x720", "picture size of the stream")
	flag.DurationVar(&cfg.poll, "poll", 5*time.Second, "how often to look whether somebody is in the room")
	flag.DurationVar(&cfg.idle, "idle", 30*time.Second, "leave after nobody else has been in the room for this long")
	flag.Parse()
	cfg.stream.source = rtc.Source(*source)
	cfg.secret = os.Getenv("PURPLEUME_API_SECRET")
	cfg.r2 = r2Config{
		accountID: os.Getenv("R2_ACCOUNT_ID"), bucket: os.Getenv("R2_BUCKET"),
		accessKey: os.Getenv("R2_ACCESS_KEY_ID"), secretKey: os.Getenv("R2_SECRET_ACCESS_KEY"),
		endpoint: os.Getenv("R2_ENDPOINT"),
	}
	cfg.publicURL = strings.TrimRight(os.Getenv("R2_PUBLIC_URL"), "/")
	cfg.stream.bucket = newBucket(cfg.r2.url(), cfg.r2.bucket, cfg.r2.accessKey, cfg.r2.secretKey)

	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	if err := os.MkdirAll(cfg.stream.dir, 0o755); err != nil {
		log.Fatal(err)
	}
	if err := clean(cfg.stream.dir); err != nil {
		log.Fatal(err)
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
	secret, room, identity, resolution string
	prefix, publicURL                  string
	poll, idle                         time.Duration
	r2                                 r2Config
	stream                             streamConfig
}

// r2Config is where the stream goes. R2_ENDPOINT is for another
// S3-compatible store; for R2 the account id is enough.
type r2Config struct {
	accountID, bucket, accessKey, secretKey, endpoint string
}

func (r r2Config) url() string {
	if r.endpoint != "" {
		return r.endpoint
	}
	return "https://" + r.accountID + ".r2.cloudflarestorage.com"
}

// check reports what is missing before the converter can join.
func (c config) check() error {
	switch {
	case c.secret == "":
		return errors.New("set PURPLEUME_API_SECRET in .env (see .env.example)")
	case c.room == "":
		return errors.New("set ROOM in .env, or start with -room NAME")
	case c.stream.source != rtc.SourceCamera && c.stream.source != rtc.SourceScreen:
		return errors.New("-source is camera or screen")
	case c.r2.accountID == "" && c.r2.endpoint == "":
		return errors.New("set R2_ACCOUNT_ID in .env (see .env.example)")
	case c.r2.bucket == "" || c.r2.accessKey == "" || c.r2.secretKey == "":
		return errors.New("set R2_BUCKET, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY in .env")
	case !strings.HasPrefix(c.publicURL, "https://") && !strings.HasPrefix(c.publicURL, "http://"):
		return errors.New("set R2_PUBLIC_URL to the bucket's public address, https://...")
	}
	if _, err := purpleume.KeyIDFromSecret(c.secret); err != nil {
		return errors.New("PURPLEUME_API_SECRET is not an API key secret (pum_sk_...)")
	}
	if _, err := exec.LookPath(c.stream.ffmpeg); err != nil {
		return errors.New("ffmpeg was not found: install it, or give its path with -ffmpeg")
	}
	return nil
}

// mintToken mints the converter's connection token. The grants are written
// out: a token without grants allows everything. The converter receives; it
// cannot publish or send messages.
func mintToken(minter *purpleume.TokenMinter, c config) (string, error) {
	no, yes := false, true
	return minter.Mint(purpleume.TokenOptions{
		Room:     c.room,
		Identity: c.identity,
		Name:     "Live stream", // shown in everyone's list of participants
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
