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

// trackFile is one recorded track, as the manifest lists it.
type trackFile struct {
	File     string    `json:"file"` // name of the object next to manifest.json
	Identity string    `json:"identity"`
	Source   string    `json:"source"` // camera, microphone or screen
	Kind     string    `json:"kind"`   // audio or video
	Codec    string    `json:"codec"`  // opus, vp8 or h264
	StartMS  int64     `json:"startMs"`
	EndMS    int64     `json:"endMs"` // both counted from the session's startedAt
	FirstAt  time.Time `json:"firstFrameAt"`
	Frames   int       `json:"frames"`
	Bytes    int64     `json:"bytes"`
}

// recordTrack writes one track to a Matroska file until the track ends: its
// publisher stops it or leaves, or the recorder leaves the room. The file is
// created with the first frame that can be written. It returns nil when no
// frame was written.
func recordTrack(dir string, ev rtc.TrackSubscribed, start time.Time) (*trackFile, error) {
	who := describeTrack(ev.Participant, ev.Publication)
	var (
		out     *mkvWriter
		file    *os.File
		entry   *trackFile
		times   timeline
		gate    = videoGate{video: ev.Track.Kind() == rtc.KindVideo, wantKey: true}
		askedAt time.Time
	)
	finish := func() {
		if file == nil {
			return
		}
		if info, err := file.Stat(); err == nil {
			entry.Bytes = info.Size()
		}
		if err := file.Close(); err != nil {
			log.Printf("%s: %v", entry.File, err)
		}
		log.Printf("saved %s (%d frames)", entry.File, entry.Frames)
	}
	defer finish()
	for {
		s, err := ev.Track.ReadSample(context.Background())
		if errors.Is(err, io.EOF) {
			return entry, nil
		}
		if err != nil {
			return entry, err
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

		if out == nil {
			info := mkvTrack{codec: codec}
			switch codec {
			case rtc.CodecOpus:
			case rtc.CodecVP8, rtc.CodecH264:
				if info, err = describe(codec, s.Data); err != nil {
					return nil, err
				}
			default:
				return nil, fmt.Errorf("the codec %q is not recorded", codec)
			}
			entry = &trackFile{
				File:     recordingName(at, ev.Participant.Identity(), string(ev.Publication.Source()), string(ev.Track.Kind())),
				Identity: ev.Participant.Identity(),
				Source:   string(ev.Publication.Source()),
				Kind:     string(ev.Track.Kind()),
				Codec:    string(codec),
				StartMS:  at.Milliseconds(),
				FirstAt:  time.Now().UTC(),
			}
			if file, err = os.OpenFile(filepath.Join(dir, entry.File), os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644); err != nil {
				return nil, err
			}
			if out, err = newMKV(file, info); err != nil {
				return entry, err
			}
			log.Printf("%s: writing %s (%s)", who, entry.File, codec)
		}
		if err := out.write(0, at, s); err != nil {
			return entry, err
		}
		entry.Frames++
		entry.EndMS = (at + s.Duration).Milliseconds()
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
// file outside the directory or the session's prefix in the bucket.
func recordingName(at time.Duration, identity, source, kind string) string {
	safe := func(s string) string { return unsafeInFile.ReplaceAllString(s, "_") }
	return fmt.Sprintf("%06d-%s-%s-%s.mkv", at.Milliseconds(), safe(identity), safe(source), safe(kind))
}

func describeTrack(p *rtc.Participant, pub *rtc.Publication) string {
	return p.Identity() + " " + string(pub.Source()) + " " + string(pub.Kind())
}
