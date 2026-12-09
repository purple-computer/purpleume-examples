package main

import (
	"context"
	"io"
	"log"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/purple-computer/purpleume-go-sdk/rtc"
)

// Without a picture for this long, the broadcast goes off the air.
const noPicture = 5 * time.Second

// streamConfig says what to send and where.
type streamConfig struct {
	rtmpURL string     // rtmp://a.rtmp.youtube.com/live2/<stream key>, never logged
	ffmpeg  string     // ffmpeg program
	encoder string     // H.264 encoder of ffmpeg
	size    string     // picture size of the broadcast, "1280x720"
	bitrate string     // video bitrate, "4500k"
	watch   string     // identity to send; empty: whoever shows video first
	source  rtc.Source // camera or screen
}

// stream sends the video (camera or screen) and the microphone of one
// participant to an RTMP service. ffmpeg decodes the VP8 or H.264 of the room
// and the Opus of the microphone, and encodes H.264 and AAC in FLV, which
// YouTube Live, Twitch and other RTMP ingests take.
type stream struct {
	cfg   streamConfig
	start time.Time
	onAir func(on bool) // called when the broadcast goes on or off the air

	mu        sync.Mutex
	pub       *rtc.Publication // the video on air
	who       string           // its participant
	run       *ffmpegRun
	since     time.Time // on air since; zero while off
	lastVideo time.Time
	lastAudio time.Duration
}

// ffmpegRun is one run of ffmpeg, one RTMP connection. There is a new one
// after every interruption; the service sees it as a reconnect.
type ffmpegRun struct {
	cmd *exec.Cmd
	in  io.WriteCloser
	out *mkvWriter
}

func newStream(cfg streamConfig, onAir func(bool)) *stream {
	if onAir == nil {
		onAir = func(bool) {}
	}
	return &stream{cfg: cfg, start: time.Now(), onAir: onAir}
}

// wants reports whether a subscribed track can be of use: video of the chosen
// source, and microphones. Of those, only the microphone of the participant
// whose video is on air is sent.
func (h *stream) wants(identity string, kind rtc.Kind, source rtc.Source) bool {
	if h.cfg.watch != "" && identity != h.cfg.watch {
		return false
	}
	if kind == rtc.KindVideo {
		return source == h.cfg.source
	}
	return source == rtc.SourceMicrophone
}

// read reads one track until it ends.
func (h *stream) read(ev rtc.TrackSubscribed) {
	video := ev.Track.Kind() == rtc.KindVideo
	var times timeline
	var askedAt time.Time
	lost := true
	for {
		s, err := ev.Track.ReadSample(context.Background())
		if err != nil {
			h.mu.Lock()
			if h.pub == ev.Publication {
				h.pause("the video has ended")
				h.pub, h.who = nil, ""
			}
			h.mu.Unlock()
			return
		}
		at := times.next(s, ev.Track.Codec(), time.Since(h.start))
		if !video {
			h.audio(ev.Participant, s, at)
			continue
		}
		lost = (lost || s.Lost > 0) && !s.Keyframe
		if !h.video(ev.Participant, ev.Publication, ev.Track.Codec(), s, at, lost) && time.Since(askedAt) > time.Second {
			askedAt = time.Now()
			_ = ev.Track.RequestKeyframe()
		}
	}
}

// video reports whether the frame was of use. If not, a keyframe would be.
func (h *stream) video(from *rtc.Participant, pub *rtc.Publication, codec rtc.Codec, s *rtc.Sample, at time.Duration, lost bool) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.pub == nil {
		h.pub, h.who = pub, from.Identity()
		log.Printf("sending %s %s (%s)", h.who, pub.Source(), codec)
	}
	if h.pub != pub || pub.Concealed() {
		return true // not wanted at all
	}
	if lost || (h.run == nil && !s.Keyframe) {
		return false
	}
	if h.run == nil {
		info, err := describe(codec, s.Data)
		if err == nil {
			h.run, err = h.begin(info)
		}
		if err != nil {
			log.Printf("could not start: %v", err)
			return false
		}
		h.lastAudio = at
		h.since = time.Now()
		log.Print("on air")
		go h.onAir(true)
	}
	h.lastVideo = time.Now()
	if err := h.run.out.write(0, at, s); err != nil {
		h.pause("ffmpeg has ended")
	}
	return true
}

func (h *stream) audio(from *rtc.Participant, s *rtc.Sample, at time.Duration) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.run == nil || at <= h.lastAudio || !owns(from, h.pub) {
		return
	}
	h.writeAudio(s, at)
}

func (h *stream) writeAudio(s *rtc.Sample, at time.Duration) {
	h.lastAudio = at
	if err := h.run.out.write(1, at, s); err != nil {
		h.pause("ffmpeg has ended")
	}
}

func owns(p *rtc.Participant, pub *rtc.Publication) bool {
	for _, x := range p.Publications() {
		if x == pub {
			return true
		}
	}
	return false
}

// silence is an Opus packet of 20 ms without sound.
var silence = []byte{0xf8, 0xff, 0xfe}

// watchdog fills in silence where no sound arrives (ffmpeg would wait for
// it) and takes a broadcast without pictures off the air.
func (h *stream) watchdog(done <-chan struct{}) {
	tick := time.NewTicker(100 * time.Millisecond)
	defer tick.Stop()
	for {
		select {
		case <-done:
			return
		case <-tick.C:
		}
		h.mu.Lock()
		if h.run != nil && time.Since(h.lastVideo) > noPicture {
			h.pause("no pictures arrive")
		}
		for h.run != nil && time.Since(h.start)-h.lastAudio > 500*time.Millisecond {
			h.writeAudio(&rtc.Sample{Data: silence, Keyframe: true}, h.lastAudio+20*time.Millisecond)
		}
		h.mu.Unlock()
	}
}

// checkConcealed takes a flagged video off the air at once. What the RTMP
// service already received is beyond the reach of this program: on YouTube,
// end the broadcast there if it must not stay in the archive.
func (h *stream) checkConcealed() {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.pub == nil || !h.pub.Concealed() {
		return
	}
	if h.run != nil {
		_ = h.run.cmd.Process.Kill() // nothing more goes out
	}
	h.pause("the video was flagged by moderation")
}

// begin starts ffmpeg, which connects to the RTMP service.
func (h *stream) begin(video mkvTrack) (*ffmpegRun, error) {
	cmd := exec.Command(h.cfg.ffmpeg, ffmpegArgs(h.cfg)...)
	cmd.Stderr = &redactor{w: os.Stderr, secret: h.cfg.rtmpURL}
	in, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	out, err := newMKV(in, video, mkvTrack{codec: rtc.CodecOpus})
	if err != nil {
		_ = in.Close()
		_ = cmd.Wait()
		return nil, err
	}
	return &ffmpegRun{cmd, in, out}, nil
}

// purpleume:excerpt start
// ffmpegArgs reads Matroska from standard input (written by mkvWriter: the
// video as it came from the room and the Opus of the microphone) and sends
// FLV over RTMP: one picture size at 30 frames a second, H.264 with a
// keyframe every 2 seconds, which YouTube and Twitch ask for, and AAC.
func ffmpegArgs(cfg streamConfig) []string {
	size := strings.Replace(cfg.size, "x", ":", 1)
	return []string{"-hide_banner", "-loglevel", "warning",
		"-f", "matroska", "-i", "pipe:0",
		// One size, whatever the publisher's network allows at the moment.
		"-vf", "scale=" + size + ":force_original_aspect_ratio=decrease,pad=" + size + ":(ow-iw)/2:(oh-ih)/2,setsar=1",
		"-r", "30", "-c:v", cfg.encoder, "-preset", "veryfast", "-tune", "zerolatency", "-pix_fmt", "yuv420p",
		"-b:v", cfg.bitrate, "-maxrate", cfg.bitrate, "-bufsize", doubled(cfg.bitrate),
		"-g", "60", "-keyint_min", "60", "-sc_threshold", "0",
		// -shortest: no sound after the last picture when the video stops.
		"-shortest", "-af", "aresample=async=1", "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-ac", "2",
		"-f", "flv", "-flvflags", "no_duration_filesize", cfg.rtmpURL}
}

// purpleume:excerpt end

// doubled is twice a bitrate such as "4500k", for ffmpeg's -bufsize.
func doubled(rate string) string {
	digits := strings.TrimRightFunc(rate, func(r rune) bool { return r < '0' || r > '9' })
	n, err := strconv.Atoi(digits)
	if err != nil {
		return rate
	}
	return strconv.Itoa(2*n) + rate[len(digits):]
}

func (h *stream) pause(why string) {
	if h.run != nil {
		log.Printf("off air: %s", why)
		h.stop()
		go h.onAir(false)
	}
}

// stop lets ffmpeg send what it has and close the RTMP connection.
func (h *stream) stop() {
	run := h.run
	if run == nil {
		return
	}
	h.run = nil
	h.since = time.Time{}
	_ = run.in.Close()
	timer := time.AfterFunc(10*time.Second, func() { _ = run.cmd.Process.Kill() })
	defer timer.Stop()
	if err := run.cmd.Wait(); err != nil {
		log.Printf("ffmpeg: %v", err)
	}
}

// end stops the broadcast.
func (h *stream) end() {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.pause("leaving the room")
}

// status returns who is on air and since when; zero while off the air.
func (h *stream) status() (string, time.Time) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.run == nil {
		return "", time.Time{}
	}
	return h.who, h.since
}

// redactor keeps the stream key out of the log: ffmpeg prints the output
// address in some of its messages.
type redactor struct {
	w      io.Writer
	secret string
}

func (r *redactor) Write(p []byte) (int, error) {
	s := string(p)
	if r.secret != "" {
		s = strings.ReplaceAll(s, r.secret, "rtmp://***")
		if i := strings.LastIndex(r.secret, "/"); i > 0 && len(r.secret)-i > 4 {
			s = strings.ReplaceAll(s, r.secret[i+1:], "***")
		}
	}
	if _, err := io.WriteString(r.w, s); err != nil {
		return 0, err
	}
	return len(p), nil
}
