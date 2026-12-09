// Command s3-recording records purpleUMe rooms and uploads the recordings to
// Amazon S3 or Cloudflare R2. Your application's server asks it to record a
// room:
//
//	curl -X POST localhost:8080/recordings -H "Authorization: Bearer $RECORDER_PASSCODE" -d '{"room":"standup"}'
//
// It joins the room as a participant that only receives, writes every track
// to a file of its own, and, once nobody else has been in the room for a
// minute, leaves and uploads the files with a manifest. See README.md.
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
	"os/signal"
	"strings"
	"syscall"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
)

type config struct {
	secret, passcode, identity, dir string
	idle                            time.Duration
	max                             int
	bucket                          bucketConfig
}

func main() {
	log.SetFlags(log.Ltime)
	loadDotEnv(".env")
	var cfg config
	flag.StringVar(&cfg.identity, "identity", "recorder", "the recorder's identity; everyone in the room sees it, with the name Recorder")
	flag.StringVar(&cfg.dir, "dir", os.TempDir(), "where the files are written until they are uploaded")
	flag.DurationVar(&cfg.idle, "idle", time.Minute, "leave after nobody else has been in the room for this long")
	flag.IntVar(&cfg.max, "max", 10, "recordings at the same time")
	flag.Parse()
	cfg.secret = os.Getenv("PURPLEUME_API_SECRET")
	cfg.passcode = os.Getenv("RECORDER_PASSCODE")
	cfg.bucket = bucketConfig{
		bucket:   os.Getenv("S3_BUCKET"),
		region:   envOr("S3_REGION", "us-east-1"),
		endpoint: os.Getenv("S3_ENDPOINT"),
		prefix:   envOr("S3_PREFIX", "recordings/"),
	}
	port := envOr("PORT", "8080")

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	r, err := setup(ctx, cfg)
	if err != nil {
		// Keep answering /healthz, so that the platform shows the log
		// rather than a crash loop; every recording request fails meanwhile.
		log.Printf("not configured: %v", err)
	}
	server := &http.Server{
		Addr:              net.JoinHostPort("", port),
		Handler:           r.routes(),
		ReadHeaderTimeout: 10 * time.Second,
	}
	go func() {
		log.Printf("listening on http://localhost:%s", port)
		if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatal(err)
		}
	}()
	<-ctx.Done()
	// Recordings leave their rooms and upload what they have; give them time.
	log.Print("stopping: uploading the recordings in progress")
	shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = server.Shutdown(shutdown)
	r.wg.Wait()
}

// setup checks the settings and creates the clients. With settings missing,
// it returns a recorder that refuses every request.
func setup(ctx context.Context, cfg config) (*recorder, error) {
	var problem string
	switch {
	case cfg.secret == "":
		problem = "set PURPLEUME_API_SECRET in .env (see .env.example)"
	case cfg.passcode == "":
		problem = "set RECORDER_PASSCODE in .env: your server sends it to start a recording"
	case cfg.bucket.bucket == "":
		problem = "set S3_BUCKET in .env"
	}
	if problem == "" {
		if _, err := purpleume.KeyIDFromSecret(cfg.secret); err != nil {
			problem = "PURPLEUME_API_SECRET is not an API key secret (pum_sk_...)"
		}
	}
	if problem != "" {
		cfg.passcode = "" // refuse every request
		return newRecorder(ctx, cfg, nil, nil), errors.New(problem)
	}
	client, err := purpleume.NewClient(cfg.secret)
	if err != nil {
		cfg.passcode = ""
		return newRecorder(ctx, cfg, nil, nil), err
	}
	b, err := newBucket(ctx, cfg.bucket)
	if err != nil {
		cfg.passcode = ""
		return newRecorder(ctx, cfg, nil, nil), err
	}
	return newRecorder(ctx, cfg, client, b), nil
}

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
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
