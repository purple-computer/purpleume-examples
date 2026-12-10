// Command camera runs on the Raspberry Pi or Jetson at the bird feeder. It
// asks the server every few seconds whether a visitor wants to watch; when
// one does, it joins the room with the Go SDK, starts the camera and
// publishes it, and when the last visitor has left the room it stops the
// camera and leaves. While nobody watches, nothing is sent.
//
//	SERVER_URL=https://feeder.example.com DEVICE_KEY=... ./camera
//
// Build it for the device with: GOOS=linux GOARCH=arm64 go build -o wildlife-camera ./camera
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/purple-computer/purpleume-go-sdk/rtc"
)

// The default camera command: the Raspberry Pi camera module as H.264
// constrained baseline with SPS and PPS before every keyframe (one a second).
const piCamera = "rpicam-vid --timeout 0 --nopreview --width 1280 --height 720 --framerate 30 --codec h264 --profile baseline --level 4.1 --intra 30 --inline --bitrate 1500000 --flush --output -"

type config struct {
	server, deviceKey string
	camera            []string      // a command that writes H.264 (Annex B) to stdout
	fps               int           // the camera's frame rate
	poll              time.Duration // how often to ask whether somebody wants to watch
	idle              time.Duration // how long to stay with nobody watching
}

func main() {
	log.SetFlags(log.Ltime)
	cfg := config{
		server:    os.Getenv("SERVER_URL"),
		deviceKey: os.Getenv("DEVICE_KEY"),
		camera:    strings.Fields(envOr("CAMERA_CMD", piCamera)),
		fps:       atoiOr(os.Getenv("FPS"), 30),
		poll:      time.Duration(atoiOr(os.Getenv("POLL_SECONDS"), 5)) * time.Second,
		idle:      time.Duration(atoiOr(os.Getenv("IDLE_SECONDS"), 30)) * time.Second,
	}
	if cfg.server == "" || cfg.deviceKey == "" {
		log.Fatal("set SERVER_URL and DEVICE_KEY")
	}
	if cfg.fps < 1 || cfg.fps > 60 || len(cfg.camera) == 0 {
		log.Fatal("FPS must be 1 to 60, and CAMERA_CMD a command")
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	log.Printf("waiting for visitors")
	for ctx.Err() == nil {
		wanted, err := fetchState(ctx, cfg)
		if err != nil {
			log.Printf("state: %v", err)
		}
		if wanted {
			log.Printf("a visitor is coming: going online")
			if err := visit(ctx, cfg); err != nil && ctx.Err() == nil {
				log.Printf("visit ended: %v", err)
			}
			log.Printf("offline, waiting for visitors")
		}
		select {
		case <-ctx.Done():
		case <-time.After(cfg.poll):
		}
	}
}

// visit joins the room, streams the camera and returns when nobody has
// watched for cfg.idle, or when the room has ended.
func visit(ctx context.Context, cfg config) error {
	getToken := func(ctx context.Context) (string, error) { return fetchToken(ctx, cfg) }
	token, err := getToken(ctx)
	if err != nil {
		return err
	}
	room, err := rtc.Connect(ctx, token, &rtc.Options{Subscribe: rtc.SubscribeNone, GetToken: getToken})
	if err != nil {
		return err
	}
	defer room.Close()
	cam, err := rtc.NewLocalTrack(rtc.LocalTrackOptions{Codec: rtc.CodecH264})
	if err != nil {
		return err
	}
	if _, err := room.Publish(ctx, cam); err != nil {
		return err
	}
	vctx, cancel := context.WithCancel(ctx)
	defer cancel() // stops the camera
	go keepStreaming(vctx, cfg, cam)

	// purpleume:excerpt start
	// Everyone else in the room is a visitor. Leave when nobody has been
	// there for cfg.idle: the camera stops, nothing is sent, and the camera
	// is no longer a participant.
	clock := newIdleClock(cfg.idle, time.Now())
	tick := time.NewTicker(2 * time.Second)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-room.Done():
			return room.Err()
		case now := <-tick.C:
			visitors := len(room.Participants())
			if clock.leave(visitors, now) {
				log.Printf("nobody has watched for %s", cfg.idle)
				return nil
			}
		}
	}
	// purpleume:excerpt end
}

// keepStreaming runs the camera command and writes its pictures to the
// track, starting it again when it stops, until ctx ends.
func keepStreaming(ctx context.Context, cfg config, cam *rtc.LocalTrack) {
	for ctx.Err() == nil {
		err := stream(ctx, cfg, cam)
		if ctx.Err() != nil {
			return
		}
		log.Printf("camera: %v; starting it again", err)
		select {
		case <-ctx.Done():
		case <-time.After(2 * time.Second):
		}
	}
}

func stream(ctx context.Context, cfg config, cam *rtc.LocalTrack) error {
	cmd := exec.CommandContext(ctx, cfg.camera[0], cfg.camera[1:]...)
	cmd.Stderr = os.Stderr
	out, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	frames, err := newFrameReader(out)
	if err == nil {
		perFrame := time.Second / time.Duration(cfg.fps)
		for {
			var frame []byte
			if frame, err = frames.Next(); err != nil {
				break
			}
			_ = cam.WriteSample(frame, perFrame) // not sent while the room reconnects
		}
	}
	_ = cmd.Process.Kill()
	_ = cmd.Wait()
	if err != nil && !errors.Is(err, io.EOF) {
		return err
	}
	return errors.New("the camera command ended")
}

func fetchState(ctx context.Context, cfg config) (bool, error) {
	body, err := call(ctx, cfg, http.MethodGet, "/api/device/state")
	if err != nil {
		return false, err
	}
	var s struct{ Stream bool }
	if err := json.Unmarshal(body, &s); err != nil {
		return false, err
	}
	return s.Stream, nil
}

func fetchToken(ctx context.Context, cfg config) (string, error) {
	body, err := call(ctx, cfg, http.MethodPost, "/api/device-token")
	return strings.TrimSpace(string(body)), err
}

// call sends a request to the server with the device key.
func call(ctx context.Context, cfg config, method, path string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, method, strings.TrimSuffix(cfg.server, "/")+path, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+cfg.deviceKey)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(res.Body, 8192))
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("%s: HTTP %d %s", path, res.StatusCode, strings.TrimSpace(string(body)))
	}
	return body, nil
}

func envOr(name, fallback string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}
	return fallback
}

func atoiOr(s string, fallback int) int {
	if n, err := strconv.Atoi(s); err == nil {
		return n
	}
	return fallback
}
