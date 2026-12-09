package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"sync"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
	"github.com/purple-computer/purpleume-go-sdk/rtc"
)

// States of a recording's conversion, in manifest.json.
const (
	convRecording  = "recording"
	convConverting = "converting"
	convDone       = "done"
	convFailed     = "failed"
)

// recording is one recording of one room: the tracks as received, one
// Matroska file each in tracks/, and after the room the MP4 files.
type recording struct {
	ID      string       `json:"id"`
	Room    string       `json:"room"`
	Started time.Time    `json:"started"`
	Ended   *time.Time   `json:"ended,omitempty"`
	Tracks  []*trackFile `json:"tracks"`
	Convert string       `json:"convert"`
	Error   string       `json:"error,omitempty"`
	// MP4 lists the finished files: one per person, and grid.mp4 when more
	// than one person was recorded.
	MP4 []string `json:"mp4"`

	dir     string
	mu      sync.Mutex
	readers sync.WaitGroup
	stop    context.CancelFunc
	done    chan struct{}
}

// trackFile is one received track. Start and End count from the start of
// the recording, so the files of one recording line up.
type trackFile struct {
	File     string `json:"file"`
	Identity string `json:"identity"`
	Name     string `json:"name"`
	Source   string `json:"source"`
	Kind     string `json:"kind"`
	Codec    string `json:"codec"`
	StartMS  int64  `json:"startMs"`
	EndMS    int64  `json:"endMs"`
}

func newRecording(root, room string, now time.Time) (*recording, error) {
	id := fmt.Sprintf("%s-%s", safeName(room), now.UTC().Format("20060102-150405"))
	dir := filepath.Join(root, id)
	if err := os.MkdirAll(filepath.Join(dir, "tracks"), 0o755); err != nil {
		return nil, err
	}
	return &recording{ID: id, Room: room, Started: now.UTC(), Tracks: []*trackFile{}, MP4: []string{}, Convert: convRecording,
		dir: dir, done: make(chan struct{})}, nil
}

// onEvent records cameras and microphones, each track to a file of its own.
func (r *recording) onEvent(room *rtc.Room, ev rtc.Event) {
	switch ev := ev.(type) {
	case rtc.TrackSubscribed:
		src := ev.Publication.Source()
		if src != rtc.SourceCamera && src != rtc.SourceMicrophone {
			room.Unsubscribe(ev.Publication) // screen shares are left out
			return
		}
		if ev.Track.Kind() == rtc.KindVideo {
			_ = ev.Publication.SetQuality(rtc.QualityHigh) // the largest layer of a simulcast camera
		}
		r.readers.Add(1)
		go func() {
			defer r.readers.Done()
			if err := r.recordTrack(ev); err != nil {
				log.Printf("%s: %s %s: %v", r.ID, ev.Participant.Identity(), src, err)
			}
		}()
	case rtc.ParticipantJoined:
		log.Printf("%s: %s joined", r.ID, ev.Participant.Identity())
	case rtc.Disconnected:
		log.Printf("%s: the recorder left the room: %s", r.ID, ev.Reason)
	}
}

// recordTrack writes one track until it ends, from its first keyframe on.
// Nothing is decoded: Opus, VP8 and H.264 go into Matroska as received.
func (r *recording) recordTrack(ev rtc.TrackSubscribed) error {
	var (
		out     *mkvWriter
		file    *os.File
		tf      *trackFile
		times   timeline
		gate    = videoGate{video: ev.Track.Kind() == rtc.KindVideo, wantKey: true}
		askedAt time.Time
		last    time.Duration
	)
	defer func() {
		if file != nil {
			_ = file.Close()
			r.mu.Lock()
			tf.EndMS = last.Milliseconds()
			r.mu.Unlock()
		}
	}()
	for {
		s, err := ev.Track.ReadSample(context.Background())
		if err != nil {
			return nil // io.EOF: the track ended or the recorder left
		}
		codec := ev.Track.Codec()
		at := times.next(s, codec, time.Since(r.Started))
		// Moderation: video that must not be shown is not written.
		write, _ := gate.next(s, ev.Publication.Concealed())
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
					return err
				}
			default:
				return fmt.Errorf("the codec %q is not recorded", codec)
			}
			name := recordingName(at, ev.Participant.Identity(), string(ev.Publication.Source()), string(ev.Track.Kind()))
			if file, err = os.OpenFile(filepath.Join(r.dir, "tracks", name), os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644); err != nil {
				return err
			}
			if out, err = newMKV(file, info); err != nil {
				return err
			}
			tf = &trackFile{File: name, Identity: ev.Participant.Identity(), Name: ev.Participant.Name(),
				Source: string(ev.Publication.Source()), Kind: string(ev.Track.Kind()), Codec: string(codec), StartMS: at.Milliseconds()}
			r.mu.Lock()
			r.Tracks = append(r.Tracks, tf)
			r.mu.Unlock()
			log.Printf("%s: writing %s", r.ID, name)
		}
		if err := out.write(0, at, s); err != nil {
			return err
		}
		last = at
	}
}

// save writes manifest.json.
func (r *recording) save() error {
	r.mu.Lock()
	b, err := json.MarshalIndent(r, "", "  ")
	r.mu.Unlock()
	if err != nil {
		return err
	}
	tmp := filepath.Join(r.dir, "manifest.json.tmp")
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, filepath.Join(r.dir, "manifest.json"))
}

// videoGate decides which frames of a track are written. Audio always is.
// Video is left out while it is concealed, and after that, or after lost
// packets, until the next keyframe: frames before it cannot be decoded.
type videoGate struct {
	video     bool
	wantKey   bool
	concealed bool
}

func (g *videoGate) next(s *rtc.Sample, concealed bool) (write, changed bool) {
	if !g.video {
		return true, false
	}
	changed = concealed != g.concealed
	g.concealed = concealed
	if concealed {
		g.wantKey = true
		return false, changed
	}
	if s.Lost > 0 {
		g.wantKey = true
	}
	if g.wantKey && !s.Keyframe {
		return false, changed
	}
	g.wantKey = false
	return true, changed
}

// askKeyframe reports whether the publisher should be asked for a keyframe.
func (g *videoGate) askKeyframe() bool { return g.video && g.wantKey && !g.concealed }

var unsafeInFile = regexp.MustCompile(`[^A-Za-z0-9_@-]`)

// recordingName is the file name of one track: start in ms, identity,
// source, kind. Every part from the server is made safe, so no name can
// place a file outside the directory.
func recordingName(at time.Duration, identity, source, kind string) string {
	safe := func(s string) string { return unsafeInFile.ReplaceAllString(s, "_") }
	return fmt.Sprintf("%06d-%s-%s-%s.mkv", at.Milliseconds(), safe(identity), safe(source), safe(kind))
}

var unsafeChars = regexp.MustCompile(`[^A-Za-z0-9_-]+`)

// safeName turns an identity or a room name into a file name.
func safeName(s string) string {
	s = unsafeChars.ReplaceAllString(s, "_")
	if len(s) > 64 {
		s = s[:64]
	}
	if s == "" || s == "_" {
		return "unnamed"
	}
	return s
}

// recorder runs the recordings, one at a time per room.
type recorder struct {
	client     *purpleume.Client
	minter     *purpleume.TokenMinter
	root       string
	identity   string
	resolution string
	ffmpeg     string
	idle       time.Duration

	mu     sync.Mutex
	active map[string]*recording // by room
}

// errNobody: the recorder never opens a room by itself.
var errNobody = errors.New("nobody is in the room")

// errBusy: the room is already being recorded.
var errBusy = errors.New("this room is already being recorded")

// mintToken mints the recorder's token. The grants are written out: a token
// without grants allows everything. The recorder receives and does nothing else.
func (rc *recorder) mintToken(room string) (string, error) {
	no, yes := false, true
	return rc.minter.Mint(purpleume.TokenOptions{
		Room:     room,
		Identity: rc.identity,
		Name:     "Recorder", // shown in everyone's list of participants
		TTL:      10 * time.Minute,
		Grants: &purpleume.Grants{
			Publish:   &no,
			Subscribe: &yes,
			Sources:   []purpleume.TrackSource{},
			Message:   &no,
		},
		// The first participant fixes the room's maximum resolution; a token
		// with another one is refused (room_resolution_mismatch).
		MaxResolution: purpleume.Resolution(rc.resolution),
	})
}

// start joins the room and records until stop, until the room has been
// empty for idle, or until the room ends; then it converts.
func (rc *recorder) start(ctx context.Context, room string) (*recording, error) {
	rc.mu.Lock()
	if rc.active[room] != nil {
		rc.mu.Unlock()
		return nil, errBusy
	}
	rc.active[room] = &recording{} // a place holder while joining
	rc.mu.Unlock()
	rec, err := rc.join(ctx, room)
	rc.mu.Lock()
	if err != nil {
		delete(rc.active, room)
	} else {
		rc.active[room] = rec
	}
	rc.mu.Unlock()
	return rec, err
}

func (rc *recorder) join(ctx context.Context, room string) (*recording, error) {
	n := 0
	for p, err := range rc.client.Participants.ListAll(ctx, room, nil) {
		var apiErr *purpleume.APIError
		if errors.As(err, &apiErr) && apiErr.Code == purpleume.CodeNotFound {
			break // the room is not open
		}
		if err != nil {
			return nil, err
		}
		if p.Identity != rc.identity {
			n++
		}
	}
	if n == 0 {
		return nil, errNobody
	}
	rec, err := newRecording(rc.root, room, time.Now())
	if err != nil {
		return nil, err
	}
	mint := func(context.Context) (string, error) { return rc.mintToken(room) }
	token, err := mint(ctx)
	if err != nil {
		return nil, err
	}
	session, cancel := context.WithCancel(context.Background())
	rec.stop = cancel
	r, err := rtc.Connect(ctx, token, &rtc.Options{GetToken: mint, OnEvent: rec.onEvent})
	if err != nil {
		cancel()
		_ = os.RemoveAll(rec.dir)
		return nil, err
	}
	_ = rec.save()
	go rc.run(session, r, rec)
	return rec, nil
}

// run waits for stop, an empty room or the end of the room, leaves, and
// converts the tracks into MP4.
func (rc *recorder) run(ctx context.Context, room *rtc.Room, rec *recording) {
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	emptySince := time.Now()
wait:
	for {
		select {
		case <-ctx.Done():
			break wait
		case <-room.Done():
			break wait
		case <-tick.C:
			if len(room.Participants()) > 0 {
				emptySince = time.Now()
			} else if time.Since(emptySince) >= rc.idle {
				log.Printf("%s: nobody else has been in the room for %s", rec.ID, rc.idle)
				break wait
			}
		}
	}
	_ = room.Close() // ends every track, so each reader returns
	rec.readers.Wait()
	end := time.Now().UTC()
	rec.mu.Lock()
	rec.Ended, rec.Convert = &end, convConverting
	rec.mu.Unlock()
	_ = rec.save()
	rc.mu.Lock()
	delete(rc.active, rec.Room) // the room may be recorded again while this one converts
	rc.mu.Unlock()
	close(rec.done)

	log.Printf("%s: converting %d track(s) into MP4", rec.ID, len(rec.Tracks))
	files, err := convert(context.Background(), rc.ffmpeg, rec.dir, rec.Tracks, end.Sub(rec.Started))
	rec.mu.Lock()
	rec.MP4 = files
	rec.Convert = convDone
	if err != nil {
		rec.Convert, rec.Error = convFailed, err.Error()
	}
	rec.mu.Unlock()
	if err := rec.save(); err != nil {
		log.Printf("%s: %v", rec.ID, err)
	}
	log.Printf("%s: %s, %v", rec.ID, rec.Convert, files)
}

// stopRoom ends the recording of a room and waits until it has left.
func (rc *recorder) stopRoom(room string) (*recording, bool) {
	rc.mu.Lock()
	rec := rc.active[room]
	rc.mu.Unlock()
	if rec == nil || rec.stop == nil {
		return nil, false
	}
	rec.stop()
	<-rec.done
	return rec, true
}

// stopAll ends every recording, on shutdown. Conversions that have not
// finished can be run again with: go run . convert recordings/<id>
func (rc *recorder) stopAll() {
	rc.mu.Lock()
	rooms := make([]string, 0, len(rc.active))
	for room := range rc.active {
		rooms = append(rooms, room)
	}
	rc.mu.Unlock()
	for _, room := range rooms {
		rc.stopRoom(room)
	}
}
