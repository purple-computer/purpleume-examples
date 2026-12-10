// Command robot is the program on the robot: it joins the robot's room with
// the rtc package of the Go SDK, publishes the camera and follows the drive
// commands that the operator page sends as room messages.
//
//	ROBOT_PASSCODE=... go run ./robot -server http://localhost:8080 -robot robot-07
//
// -camera test (the default) sends a test pattern; -camera /dev/video0 sends
// a USB or CSI camera through V4L2. ffmpeg encodes the picture to VP8.
package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/purple-computer/purpleume-go-sdk/rtc"
)

func main() {
	log.SetFlags(log.Ltime | log.Lmicroseconds)
	loadDotEnv(".env")
	server := flag.String("server", envOr("SERVER_URL", "http://localhost:8080"), "the robot-teleop server that signs the tokens (default $SERVER_URL)")
	robot := flag.String("robot", envOr("ROBOT_ID", "robot-07"), "this robot's identity, also its room (default $ROBOT_ID)")
	var cam cameraConfig
	flag.StringVar(&cam.device, "camera", envOr("CAMERA", "test"), "test, or a V4L2 device such as /dev/video0 (default $CAMERA)")
	flag.StringVar(&cam.size, "size", "640x480", "picture size")
	flag.IntVar(&cam.fps, "fps", 30, "frames per second")
	flag.StringVar(&cam.bitrate, "bitrate", "800k", "video bitrate")
	ffmpeg := flag.String("ffmpeg", "ffmpeg", "ffmpeg program")
	timeout := flag.Duration("timeout", 500*time.Millisecond, "stop the motors this long after the last command")
	flag.Parse()
	passcode := os.Getenv("ROBOT_PASSCODE")

	switch err := cam.check(); {
	case err != nil:
		log.Fatal(err)
	case passcode == "":
		log.Fatal("set ROBOT_PASSCODE, the same as on the server")
	}
	if _, err := exec.LookPath(*ffmpeg); err != nil {
		log.Fatal("ffmpeg was not found: install it, or give its path with -ffmpeg")
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	motor := LogMotor{Log: log.Default()}
	if err := run(ctx, tokenSource{server: *server, robot: *robot, passcode: passcode}, cam, *ffmpeg, NewDriver(motor, *timeout)); err != nil && ctx.Err() == nil {
		motor.Stop("program ended")
		log.Fatal(err)
	}
	motor.Stop("program ended")
}

// run joins the room, publishes the camera and drives until ctx ends.
func run(ctx context.Context, tokens tokenSource, cam cameraConfig, ffmpeg string, d *Driver) error {
	token, err := tokens.get(ctx)
	if err != nil {
		return err
	}
	// purpleume:excerpt start
	room, err := rtc.Connect(ctx, token, &rtc.Options{
		GetToken:  tokens.get,        // a fresh token when the room reconnects
		Subscribe: rtc.SubscribeNone, // the robot sends video; it needs none
		Messages:  true,
		OnMessage: func(_ *rtc.Room, m rtc.Message) {
			// From is set by the server; a message from the REST API has none.
			if m.Topic != "cmd" || m.From == nil {
				return
			}
			if err := d.Command(m.From.Identity, m.Payload); err != nil {
				log.Printf("command from %s: %v", m.From.Identity, err)
			}
		},
		OnEvent: func(_ *rtc.Room, ev rtc.Event) {
			switch ev := ev.(type) {
			case rtc.Reconnecting:
				d.Pause("reconnecting") // the operator cannot see what the robot sees
			case rtc.Reconnected:
				d.Resume()
			case rtc.ParticipantLeft:
				d.Left(ev.Participant.Identity())
			}
		},
	})
	if err != nil {
		return err
	}
	defer room.Close()
	track, err := rtc.NewLocalTrack(rtc.LocalTrackOptions{Codec: rtc.CodecVP8, Source: rtc.SourceCamera})
	if err != nil {
		return err
	}
	if _, err := room.Publish(ctx, track); err != nil {
		return err
	}
	// purpleume:excerpt end
	log.Printf("in room %s, sending the camera", room.Name())

	go watchdog(ctx, room, d)
	go sendTelemetry(ctx, room, d)
	done := make(chan error, 1)
	go func() { done <- stream(ctx, cam, ffmpeg, track) }()
	select {
	case <-ctx.Done():
		return nil
	case <-room.Done():
		d.Pause("left the room")
		return room.Err()
	case err := <-done:
		return err
	}
}

// watchdog stops the motors when commands stop coming.
func watchdog(ctx context.Context, room *rtc.Room, d *Driver) {
	t := time.NewTicker(50 * time.Millisecond)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-room.Done():
			return
		case <-t.C:
			d.Tick()
		}
	}
}

// sendTelemetry sends the robot's state to everyone in the room twice a second.
func sendTelemetry(ctx context.Context, room *rtc.Room, d *Driver) {
	t := time.NewTicker(500 * time.Millisecond)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-room.Done():
			return
		case <-t.C:
		}
		if room.MessagesState() != rtc.MessagesOpen {
			continue
		}
		payload, _ := json.Marshal(d.Telemetry())
		send, cancel := context.WithTimeout(ctx, 2*time.Second)
		_, err := room.SendMessage(send, string(payload), &rtc.MessageOptions{Topic: "telemetry"})
		cancel()
		if err != nil && ctx.Err() == nil {
			log.Printf("telemetry not sent: %v", err)
		}
	}
}

// stream runs ffmpeg and writes each VP8 frame to the track.
func stream(ctx context.Context, cam cameraConfig, ffmpeg string, track *rtc.LocalTrack) error {
	cmd := exec.CommandContext(ctx, ffmpeg, ffmpegArgs(cam)...)
	cmd.Stderr = os.Stderr
	out, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	defer cmd.Wait() //nolint:errcheck // the exit status after a cancel says nothing
	ivf, err := newIVFReader(out)
	if err != nil {
		return err
	}
	frame := time.Second / time.Duration(cam.fps)
	for {
		data, err := ivf.next()
		if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
			return errors.New("ffmpeg stopped sending video")
		}
		if err != nil {
			return err
		}
		// While the room reconnects nothing is sent, and the write succeeds.
		if err := track.WriteSample(data, frame); err != nil {
			return err
		}
	}
}

// tokenSource asks the server for the robot's token.
type tokenSource struct {
	server, robot, passcode string
	client                  *http.Client
}

func (t tokenSource) get(ctx context.Context) (string, error) {
	u, err := url.JoinPath(t.server, "/api/robot-token")
	if err != nil {
		return "", err
	}
	body, _ := json.Marshal(map[string]string{"robot": t.robot})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, u, bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	req.Header.Set("content-type", "application/json")
	req.Header.Set("authorization", "Bearer "+t.passcode)
	client := t.client
	if client == nil {
		client = &http.Client{Timeout: 10 * time.Second}
	}
	res, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	var answer struct{ Token, Error string }
	_ = json.NewDecoder(io.LimitReader(res.Body, 1<<16)).Decode(&answer)
	if res.StatusCode != http.StatusOK {
		if answer.Error == "" {
			answer.Error = res.Status
		}
		return "", fmt.Errorf("token server: %s", answer.Error)
	}
	if answer.Token == "" {
		return "", errors.New("token server sent no token")
	}
	return answer.Token, nil
}

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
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
