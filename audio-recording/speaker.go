package main

import (
	"bufio"
	"os"
	"sync"
	"time"

	"github.com/purple-computer/purpleume-go-sdk/rtc"
)

// maxDrift: when a speaker's file is further behind the shared timeline than
// this, the gap is filled with silence. Network jitter stays well below it.
const maxDrift = 200 * time.Millisecond

// speaker is one person's file. Every file of a recording starts at the same
// moment (the recording's start), so silence is written before a speaker's
// first word, while they are muted or away, and at the end, and the files
// line up in an editor without moving them.
type speaker struct {
	Identity string `json:"identity"`
	Name     string `json:"name"`
	File     string `json:"file"`
	// FirstAudio is when the first packet of this speaker arrived, in
	// seconds from the start of the recording.
	FirstAudio float64 `json:"firstAudioSeconds"`
	Seconds    float64 `json:"seconds"`

	mu      sync.Mutex
	start   time.Time
	f       *os.File
	buf     *bufio.Writer
	ogg     *oggOpus
	written time.Duration
	heard   bool
}

func newSpeaker(path string, start time.Time, serial uint32) (*speaker, error) {
	f, err := os.Create(path)
	if err != nil {
		return nil, err
	}
	buf := bufio.NewWriter(f)
	ogg, err := newOggOpus(buf, serial)
	if err != nil {
		f.Close()
		return nil, err
	}
	return &speaker{start: start, f: f, buf: buf, ogg: ogg}, nil
}

// write adds one Opus packet that arrived at now. If the file is behind the
// place where the packet belongs, silence fills the gap first.
func (s *speaker) write(packet []byte, now time.Time) error {
	d := rtc.OpusDuration(packet)
	if d <= 0 {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.heard {
		s.heard = true
		s.FirstAudio = now.Sub(s.start).Seconds()
	}
	if err := s.silenceUntil(now.Sub(s.start)-d, maxDrift); err != nil {
		return err
	}
	s.written += d
	return s.ogg.write(packet, d)
}

// silenceUntil writes 20 ms silence frames up to at, when the file is more
// than slack behind it.
func (s *speaker) silenceUntil(at, slack time.Duration) error {
	if at-s.written <= slack {
		return nil
	}
	for s.written+silenceDuration <= at {
		if err := s.ogg.write(silenceFrame, silenceDuration); err != nil {
			return err
		}
		s.written += silenceDuration
	}
	return nil
}

// finish pads the file with silence to the end of the recording and closes it.
func (s *speaker) finish(end time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	err := s.silenceUntil(end.Sub(s.start), 0)
	if cerr := s.ogg.close(); err == nil {
		err = cerr
	}
	if ferr := s.buf.Flush(); err == nil {
		err = ferr
	}
	if cerr := s.f.Close(); err == nil {
		err = cerr
	}
	s.Seconds = s.written.Seconds()
	return err
}
