package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"time"

	"github.com/purple-computer/purpleume-go-sdk/rtc"
)

// recordTrack writes one track to a Matroska file until the track ends: its
// publisher stops it or leaves, or the recorder leaves the room. The file is
// created with the first frame that can be written.
func recordTrack(dir string, ev rtc.TrackSubscribed, start time.Time) error {
	who := describeTrack(ev.Participant, ev.Publication)
	var (
		out     *mkvWriter
		file    *os.File
		name    string
		frames  int
		times   timeline
		gate    = videoGate{video: ev.Track.Kind() == rtc.KindVideo, wantKey: true}
		askedAt time.Time
	)
	defer func() {
		if file != nil {
			if err := file.Close(); err != nil {
				log.Printf("%s: %v", name, err)
			}
			log.Printf("saved %s (%d frames)", name, frames)
		}
	}()
	for {
		// purpleume:excerpt start
		s, err := ev.Track.ReadSample(context.Background())
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return err
		}
		codec := ev.Track.Codec()
		at := times.next(s, codec, time.Since(start))

		// Moderation: video that must not be shown is not written. Check it
		// for every frame: with the action "blur" the frames keep arriving.
		write, change := gate.next(s, ev.Publication.Concealed())
		switch change {
		case concealStarted:
			log.Printf("%s: concealed by moderation, not written until it is lifted", who)
		case concealLifted:
			log.Printf("%s: no longer concealed, written again from the next keyframe", who)
		}
		if gate.askKeyframe() && time.Since(askedAt) > time.Second {
			askedAt = time.Now()
			_ = ev.Track.RequestKeyframe()
		}
		if !write {
			continue
		}
		// purpleume:excerpt end

		if out == nil {
			info := mkvTrack{codec: codec}
			switch codec {
			case rtc.CodecOpus:
			case rtc.CodecVP8, rtc.CodecH264:
				if info, err = describe(codec, s.Data); err != nil {
					return err
				}
			default:
				return fmt.Errorf("the codec %q is not recorded", codec)
			}
			name = recordingName(at, ev.Participant.Identity(), string(ev.Publication.Source()), string(ev.Track.Kind()))
			if file, err = os.OpenFile(filepath.Join(dir, name), os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644); err != nil {
				return err
			}
			if out, err = newMKV(file, info); err != nil {
				return err
			}
			log.Printf("%s: writing %s (%s)", who, name, codec)
		}
		if err := out.write(0, at, s); err != nil {
			return err
		}
		frames++
	}
}

// videoGate decides which frames of a track are written. Audio always is.
// Video is left out while it is concealed, and after that, or after lost
// packets, until the next keyframe: frames before it cannot be decoded.
type videoGate struct {
	video     bool
	wantKey   bool
	concealed bool
}

type concealChange int

const (
	concealSame concealChange = iota
	concealStarted
	concealLifted
)

func (g *videoGate) next(s *rtc.Sample, concealed bool) (write bool, change concealChange) {
	if !g.video {
		return true, concealSame
	}
	if concealed != g.concealed {
		g.concealed = concealed
		change = concealLifted
		if concealed {
			change = concealStarted
		}
	}
	if concealed {
		g.wantKey = true
		return false, change
	}
	if s.Lost > 0 {
		g.wantKey = true
	}
	if g.wantKey && !s.Keyframe {
		return false, change
	}
	g.wantKey = false
	return true, change
}

// askKeyframe reports whether the publisher should be asked for a keyframe:
// the gate waits for one and the picture may be written.
func (g *videoGate) askKeyframe() bool { return g.video && g.wantKey && !g.concealed }

var unsafeInFile = regexp.MustCompile(`[^A-Za-z0-9_.@-]`)

// recordingName is the file name of one track. Every part that comes from the
// server is made safe, not only the identity, so that no name can place a
// file outside the directory.
func recordingName(at time.Duration, identity, source, kind string) string {
	safe := func(s string) string { return unsafeInFile.ReplaceAllString(s, "_") }
	return fmt.Sprintf("%06d-%s-%s-%s.mkv", at.Milliseconds(), safe(identity), safe(source), safe(kind))
}
