package main

import (
	"bytes"
	"context"
	"errors"
	"io"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/purple-computer/purpleume-go-sdk/rtc"
)

const (
	playlistName = "index.m3u8"
	// Without a picture for this long, the stream goes off the air.
	noPicture = 5 * time.Second
	// Segments not in the playlist any more are deleted after this long, so
	// that a player that has just read the playlist can still fetch them.
	keepUnlisted = 30 * time.Second
)

// streamConfig says what to stream and where to write it.
type streamConfig struct {
	dir     string     // playlist and segments
	ffmpeg  string     // ffmpeg program
	encoder string     // H.264 encoder of ffmpeg
	size    string     // picture size of the stream, "1280x720"
	watch   string     // identity to stream; empty: whoever shows video first
	source  rtc.Source // camera or screen
}

// stream turns the video (camera or screen) and the microphone of one
// participant into HLS. ffmpeg decodes the VP8 or H.264 of the room and the
// Opus of the microphone, and encodes H.264 and AAC, which every HLS player
// knows. Neither VP8 nor Opus can go into HLS's MPEG-TS segments as they are.
type stream struct {
	cfg   streamConfig
	start time.Time

	mu        sync.Mutex
	pub       *rtc.Publication // the video on air
	who       string           // its participant
	run       *hlsRun
	since     time.Time // on air since; zero while off
	lastVideo time.Time
	lastAudio time.Duration
}

// hlsRun is one run of ffmpeg. There is a new one after every interruption.
type hlsRun struct {
	cmd *exec.Cmd
	in  io.WriteCloser
	out *mkvWriter
}

func newStream(cfg streamConfig) *stream {
	return &stream{cfg: cfg, start: time.Now()}
}

// wants reports whether a subscribed track can be of use: video of the chosen
// source, and microphones. Of those, only the microphone of the participant
// whose video is on air is streamed.
func (h *stream) wants(identity string, kind rtc.Kind, source rtc.Source) bool {
	if h.cfg.watch != "" && identity != h.cfg.watch {
		return false
	}
	if kind == rtc.KindVideo {
		return source == h.cfg.source
	}
	return source == rtc.SourceMicrophone
}

// purpleume:excerpt start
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

// purpleume:excerpt end

// video reports whether the frame was of use. If not, a keyframe would be.
func (h *stream) video(from *rtc.Participant, pub *rtc.Publication, codec rtc.Codec, s *rtc.Sample, at time.Duration, lost bool) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.pub == nil {
		h.pub, h.who = pub, from.Identity()
		log.Printf("streaming %s %s (%s)", h.who, pub.Source(), codec)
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
			h.run, err = h.begin(info, at)
		}
		if err != nil {
			log.Printf("could not start: %v", err)
			return false
		}
		h.lastAudio = at
		h.since = time.Now()
		log.Print("on air")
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
// it), takes a stream without pictures off the air and deletes old segments.
func (h *stream) watchdog(done <-chan struct{}) {
	tick := time.NewTicker(100 * time.Millisecond)
	defer tick.Stop()
	lastSweep := time.Now()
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
		if time.Since(lastSweep) > 10*time.Second {
			lastSweep = time.Now()
			if err := sweep(h.cfg.dir, time.Now()); err != nil {
				log.Printf("could not delete old segments: %v", err)
			}
		}
	}
}

// checkConcealed takes a flagged video off the air. What was already cut into
// segments shows it too, so those go as well. Copies that a CDN or a player
// holds are beyond the reach of this program: purge them there.
func (h *stream) checkConcealed() {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.pub == nil || !h.pub.Concealed() {
		return
	}
	if h.run != nil {
		_ = h.run.cmd.Process.Kill() // no last segment
	}
	h.pause("the video was flagged by moderation")
	if err := clean(h.cfg.dir); err != nil {
		log.Printf("could not delete the segments: %v", err)
	}
}

// begin starts ffmpeg for a video that starts at the time at.
func (h *stream) begin(video mkvTrack, at time.Duration) (*hlsRun, error) {
	// Players do not follow a stream whose segment numbers go back. Without
	// a playlist to go on with, the clock gives a higher number.
	numbers := "generic"
	if _, err := os.Stat(filepath.Join(h.cfg.dir, playlistName)); err != nil {
		numbers = "epoch"
	}
	cmd := exec.Command(h.cfg.ffmpeg, ffmpegArgs(h.cfg, at, numbers, "s"+strconv.FormatInt(time.Now().UnixMilli(), 36))...)
	cmd.Stderr = os.Stderr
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
	return &hlsRun{cmd, in, out}, nil
}

// ffmpegArgs reads Matroska from standard input (written by mkvWriter: the
// video as received and the Opus of the microphone) and writes HLS: one
// picture size, H.264 and AAC, segments of 2 seconds, each starting with a
// keyframe.
func ffmpegArgs(cfg streamConfig, at time.Duration, numbers, prefix string) []string {
	size := strings.Replace(cfg.size, "x", ":", 1)
	return []string{"-hide_banner", "-loglevel", "warning",
		"-f", "matroska", "-i", "pipe:0",
		// One size, whatever the publisher's network allows at the moment.
		"-vf", "scale=" + size + ":force_original_aspect_ratio=decrease,pad=" + size + ":(ow-iw)/2:(oh-ih)/2,setsar=1",
		"-r", "30", "-c:v", cfg.encoder, "-preset", "veryfast", "-pix_fmt", "yuv420p",
		"-b:v", "2500k", "-maxrate", "2500k", "-bufsize", "5000k",
		"-force_key_frames", "expr:gte(t,n_forced*2)",
		// -shortest: no sound after the last picture when the video stops.
		"-shortest", "-af", "aresample=async=1", "-c:a", "aac", "-b:a", "128k", "-ar", "48000",
		"-f", "hls", "-hls_time", "2", "-hls_list_size", "6",
		"-hls_start_number_source", numbers, "-output_ts_offset", strconv.FormatFloat(at.Seconds(), 'f', 3, 64),
		// delete_segments: ffmpeg deletes segments that have left the list.
		// append_list goes on with the playlist of the run before.
		// temp_file: a segment appears under its name only when complete.
		"-hls_flags", "delete_segments+append_list+discont_start+omit_endlist+program_date_time+temp_file",
		"-hls_segment_filename", filepath.Join(cfg.dir, prefix+"-%05d.ts"),
		filepath.Join(cfg.dir, playlistName)}
}

func (h *stream) pause(why string) {
	if h.run != nil {
		log.Printf("off air: %s", why)
		h.stop()
	}
}

// stop lets ffmpeg finish its last segment.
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

// end stops ffmpeg and marks the playlist as complete: players stop at its
// last segment instead of waiting for more.
func (h *stream) end() {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.stop()
	if err := endPlaylist(filepath.Join(h.cfg.dir, playlistName)); err != nil && !errors.Is(err, os.ErrNotExist) {
		log.Printf("could not end the playlist: %v", err)
	}
}

// onAir returns who is on air and since when; zero while off the air.
func (h *stream) onAir() (string, time.Time) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.run == nil {
		return "", time.Time{}
	}
	return h.who, h.since
}

// endPlaylist appends EXT-X-ENDLIST to a playlist that does not have it.
func endPlaylist(path string) error {
	b, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	if bytes.Contains(b, []byte("#EXT-X-ENDLIST")) {
		return nil
	}
	if len(b) > 0 && b[len(b)-1] != '\n' {
		b = append(b, '\n')
	}
	return writeAtomically(path, append(b, "#EXT-X-ENDLIST\n"...))
}

func writeAtomically(path string, b []byte) error {
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

// clean deletes the playlist and every segment.
func clean(dir string) error {
	var err error
	for _, pattern := range []string{"*.ts", "*.tmp", playlistName} {
		files, _ := filepath.Glob(filepath.Join(dir, pattern))
		for _, f := range files {
			if e := os.Remove(f); e != nil && !errors.Is(e, os.ErrNotExist) {
				err = e
			}
		}
	}
	return err
}

// sweep deletes segments that the playlist no longer lists, once they are
// older than keepUnlisted, and leftovers of an interrupted write. ffmpeg
// deletes most of them itself (delete_segments); this catches those of a run
// that was killed, or of a playlist that was deleted.
func sweep(dir string, now time.Time) error {
	listed := map[string]bool{}
	if b, err := os.ReadFile(filepath.Join(dir, playlistName)); err == nil {
		for _, line := range strings.Split(string(b), "\n") {
			if line = strings.TrimSpace(line); line != "" && !strings.HasPrefix(line, "#") {
				listed[filepath.Base(line)] = true
			}
		}
	}
	var err error
	for _, pattern := range []string{"*.ts", "*.tmp"} {
		files, _ := filepath.Glob(filepath.Join(dir, pattern))
		for _, f := range files {
			info, e := os.Stat(f)
			if e != nil || listed[filepath.Base(f)] || now.Sub(info.ModTime()) < keepUnlisted {
				continue
			}
			if e := os.Remove(f); e != nil && !errors.Is(e, os.ErrNotExist) {
				err = e
			}
		}
	}
	return err
}
