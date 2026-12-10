// Command camera runs on the Jetson. It joins the camera's room as a
// participant with the Go SDK, publishes the camera as H.264 encoded by a
// GStreamer pipeline (the Jetson's hardware encoder, nvv4l2h264enc), and
// forwards what your vision program detects as messages to the viewers.
//
//	SERVER_URL=https://cams.example.com DEVICE_KEY=... ./camera
//	SOURCE=test ENCODER=x264enc ...   a test picture on any Linux machine
//
// Build it for the Jetson with: GOOS=linux GOARCH=arm64 go build -o jetson-camera ./camera
package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/purple-computer/purpleume-go-sdk/rtc"
)

type config struct {
	server, deviceKey string
	gst               string // gst-launch-1.0
	detectionsAddr    string // UDP, from your vision program
	video             video
}

func main() {
	log.SetFlags(log.Ltime)
	cfg := config{
		server:         os.Getenv("SERVER_URL"),
		deviceKey:      os.Getenv("DEVICE_KEY"),
		gst:            envOr("GST_LAUNCH", "gst-launch-1.0"),
		detectionsAddr: envOr("DETECTIONS_ADDR", "127.0.0.1:5005"),
		video: video{
			Source:   envOr("SOURCE", "csi"),
			Device:   envOr("V4L2_DEVICE", "/dev/video0"),
			SensorID: atoiOr(os.Getenv("SENSOR_ID"), 0),
			Width:    atoiOr(os.Getenv("WIDTH"), 1280),
			Height:   atoiOr(os.Getenv("HEIGHT"), 720),
			FPS:      atoiOr(os.Getenv("FPS"), 30),
			Bitrate:  atoiOr(os.Getenv("BITRATE"), 2_000_000),
			Encoder:  envOr("ENCODER", "nvv4l2h264enc"),
		},
	}
	if cfg.server == "" || cfg.deviceKey == "" {
		log.Fatal("set SERVER_URL and DEVICE_KEY")
	}
	if err := cfg.video.check(); err != nil {
		log.Fatal(err)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	found := &latest{}
	if cfg.detectionsAddr != "" && cfg.detectionsAddr != "off" {
		conn, err := net.ListenPacket("udp", cfg.detectionsAddr)
		if err != nil {
			log.Fatalf("detections: %v", err)
		}
		log.Printf("detections: listening on udp://%s", cfg.detectionsAddr)
		go listenDetections(ctx, conn, found)
	}

	// The room reconnects by itself; this loop is for when it ends for good
	// (the server restarted with a new session it could not resume, the
	// network was gone for long, the participant was removed).
	backoff := 2 * time.Second
	for ctx.Err() == nil {
		started := time.Now()
		err := session(ctx, cfg, found)
		if ctx.Err() != nil {
			break
		}
		if time.Since(started) > time.Minute {
			backoff = 2 * time.Second
		}
		log.Printf("left the room: %v; joining again in %s", err, backoff)
		select {
		case <-ctx.Done():
		case <-time.After(backoff):
		}
		backoff = min(backoff*2, time.Minute)
	}
}

// session joins the room, publishes the camera and runs until the room ends.
func session(ctx context.Context, cfg config, found *latest) error {
	getToken := func(ctx context.Context) (string, error) { return fetchToken(ctx, cfg.server, cfg.deviceKey) }
	token, err := getToken(ctx)
	if err != nil {
		return err
	}
	// purpleume:excerpt start
	// The camera only publishes: it subscribes to nothing, and opens the
	// connection for messages to send detections.
	room, err := rtc.Connect(ctx, token, &rtc.Options{
		Subscribe: rtc.SubscribeNone,
		Messages:  true,
		GetToken:  getToken, // for reconnecting after the token has expired
		OnEvent: func(_ *rtc.Room, ev rtc.Event) {
			switch ev := ev.(type) {
			case rtc.ParticipantJoined:
				log.Printf("%s is watching", ev.Participant.Identity())
			case rtc.LimitExceeded:
				log.Printf("limit: %+v (lower WIDTH, HEIGHT or BITRATE)", ev)
			}
		},
	})
	if err != nil {
		return err
	}
	defer room.Close()
	// H.264 from GStreamer, written one picture at a time. The encoder makes
	// a keyframe every second, which is when a new viewer starts to see.
	cam, err := rtc.NewLocalTrack(rtc.LocalTrackOptions{Codec: rtc.CodecH264})
	if err != nil {
		return err
	}
	if _, err := room.Publish(ctx, cam); err != nil {
		return err
	}
	send := func(ctx context.Context, p string) error {
		if room.MessagesState() != rtc.MessagesOpen {
			return nil // still opening, or reconnecting: the next detections follow soon
		}
		_, err := room.SendMessage(ctx, p, &rtc.MessageOptions{Topic: "detections"})
		return err
	}
	// purpleume:excerpt end
	log.Printf("in room %s, publishing the camera", room.Name())

	sctx, cancel := context.WithCancel(ctx)
	defer cancel()
	go func() {
		<-room.Done()
		cancel()
	}()
	tick := time.NewTicker(200 * time.Millisecond)
	defer tick.Stop()
	go forwardDetections(sctx, found, send, tick.C)
	for sctx.Err() == nil {
		if err := stream(sctx, cfg, cam); err != nil && sctx.Err() == nil {
			log.Printf("camera: %v; starting it again", err)
			select {
			case <-sctx.Done():
			case <-time.After(2 * time.Second):
			}
		}
	}
	if err := room.Err(); err != nil {
		return err
	}
	return ctx.Err()
}

// stream runs the GStreamer pipeline and writes its pictures to the track
// until the pipeline stops or ctx ends.
func stream(ctx context.Context, cfg config, cam *rtc.LocalTrack) error {
	cmd := exec.CommandContext(ctx, cfg.gst, gstArgs(cfg.video)...)
	cmd.Stderr = os.Stderr
	out, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	frames, err := newFrameReader(out)
	if err != nil {
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		return err
	}
	perFrame := time.Second / time.Duration(cfg.video.FPS)
	var readErr error
	for {
		frame, err := frames.Next()
		if err != nil {
			if !errors.Is(err, io.EOF) {
				readErr = err
			}
			break
		}
		// Errors here are a room that is reconnecting: what is written
		// meanwhile is not sent, and the next keyframe starts the picture again.
		_ = cam.WriteSample(frame, perFrame)
	}
	_ = cmd.Process.Kill()
	if err := cmd.Wait(); err != nil && ctx.Err() == nil {
		return fmt.Errorf("gst-launch-1.0: %w", err)
	}
	if readErr != nil {
		return readErr
	}
	return errors.New("the pipeline ended")
}

// fetchToken asks the server for the camera's token with the device key.
func fetchToken(ctx context.Context, server, key string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimSuffix(server, "/")+"/api/device-token", nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Authorization", "Bearer "+key)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(res.Body, 8192))
	if res.StatusCode != http.StatusOK {
		return "", fmt.Errorf("device token: HTTP %d %s", res.StatusCode, strings.TrimSpace(string(body)))
	}
	return strings.TrimSpace(string(body)), nil
}

func envOr(name, fallback string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}
	return fallback
}
