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

// States of the notes of a recording, in manifest.json.
const (
	notesRecording = "recording"
	notesWriting   = "writing"
	notesDone      = "done"
	notesFailed    = "failed"
)

// recording is one meeting: a participant called "notetaker" that receives
// audio only, a file per speaker, and afterwards transcript.txt and notes.md.
type recording struct {
	ID      string     `json:"id"`
	Room    string     `json:"room"`
	Started time.Time  `json:"started"`
	Ended   *time.Time `json:"ended,omitempty"`
	// Speakers in the order they were first heard.
	Speakers []*speaker `json:"speakers"`
	// Notes is recording, writing, done or failed.
	Notes      string `json:"notes"`
	NotesError string `json:"notesError,omitempty"`

	dir     string
	mu      sync.Mutex
	byID    map[string]*speaker
	names   map[string]bool
	readers sync.WaitGroup
	stop    context.CancelFunc
	done    chan struct{}
}

func newRecording(root, room string, now time.Time) (*recording, error) {
	id := fmt.Sprintf("%s-%s", safeName(room), now.UTC().Format("20060102-150405"))
	dir := filepath.Join(root, id)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	return &recording{ID: id, Room: room, Started: now.UTC(), Speakers: []*speaker{}, Notes: notesRecording, dir: dir,
		byID: map[string]*speaker{}, names: map[string]bool{}, done: make(chan struct{})}, nil
}

// speakerFor returns the file of an identity, opening it the first time. A
// speaker who leaves and comes back goes on in the same file.
func (r *recording) speakerFor(identity, name string) (*speaker, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if s := r.byID[identity]; s != nil {
		return s, nil
	}
	file := safeName(identity) + ".ogg"
	for i := 2; r.names[file]; i++ {
		file = fmt.Sprintf("%s-%d.ogg", safeName(identity), i)
	}
	s, err := newSpeaker(filepath.Join(r.dir, file), r.Started, uint32(len(r.byID)+1))
	if err != nil {
		return nil, err
	}
	s.Identity, s.Name, s.File = identity, name, file
	r.byID[identity], r.names[file] = s, true
	r.Speakers = append(r.Speakers, s)
	return s, nil
}

// onEvent keeps the microphones and drops everything else. The room already
// carries Opus, so each packet goes into the speaker's Ogg file as it is.
func (r *recording) onEvent(room *rtc.Room, ev rtc.Event) {
	switch ev := ev.(type) {
	case rtc.TrackSubscribed:
		if ev.Track.Kind() != rtc.KindAudio || ev.Publication.Source() != rtc.SourceMicrophone {
			room.Unsubscribe(ev.Publication) // a screen share's sound, for example
			return
		}
		sp, err := r.speakerFor(ev.Participant.Identity(), ev.Participant.Name())
		if err != nil {
			log.Printf("cannot open the file of %s: %v", ev.Participant.Identity(), err)
			return
		}
		log.Printf("%s: recording %s into %s", r.ID, ev.Participant.Identity(), sp.File)
		r.readers.Add(1)
		go func() {
			defer r.readers.Done()
			for {
				// One Opus packet at a time, in order; io.EOF when the
				// track ends (muted for good, left, or the room closed).
				s, err := ev.Track.ReadSample(context.Background())
				if err != nil {
					return
				}
				if err := sp.write(s.Data, time.Now()); err != nil {
					log.Printf("%s: writing %s: %v", r.ID, sp.File, err)
					return
				}
			}
		}()
	case rtc.TrackMuted:
		// Nothing arrives while muted; the next packet fills the gap with silence.
		log.Printf("%s: %s muted=%t", r.ID, ev.Participant.Identity(), ev.Muted)
	case rtc.Disconnected:
		log.Printf("%s: the notetaker left the room: %s", r.ID, ev.Reason)
	}
}

// finish closes every file at the same length and writes manifest.json.
func (r *recording) finish(end time.Time) error {
	r.readers.Wait()
	r.mu.Lock()
	defer r.mu.Unlock()
	end = end.UTC()
	r.Ended = &end
	var errs []error
	for _, s := range r.Speakers {
		errs = append(errs, s.finish(end))
	}
	r.Notes = notesWriting
	errs = append(errs, r.saveLocked())
	return errors.Join(errs...)
}

// setNotes records the outcome of writeNotes in the manifest.
func (r *recording) setNotes(err error) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.Notes, r.NotesError = notesDone, ""
	if err != nil {
		r.Notes, r.NotesError = notesFailed, err.Error()
	}
	return r.saveLocked()
}

// saveLocked writes manifest.json; r.mu is held.
func (r *recording) saveLocked() error {
	b, err := json.MarshalIndent(r, "", "  ")
	if err != nil {
		return err
	}
	tmp := filepath.Join(r.dir, "manifest.json.tmp")
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, filepath.Join(r.dir, "manifest.json"))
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

// recorder runs the notetakers, one at a time per room.
type recorder struct {
	client     *purpleume.Client
	minter     *purpleume.TokenMinter
	ai         *aiClient
	prompt     string
	root       string
	identity   string
	resolution string
	idle       time.Duration
	// send sends a message into a room from the server; tests replace it.
	send func(room, topic, payload string) error
	logf func(format string, args ...any)

	mu     sync.Mutex
	active map[string]*recording // by room
}

// errNobody: the recorder never opens a room by itself.
var errNobody = errors.New("nobody is in the room")

// errBusy: the room already has a notetaker.
var errBusy = errors.New("this room already has a notetaker")

// mintToken mints the recorder's token. The grants are written out: a token
// without grants allows everything. The recorder receives and does nothing else.
func (rc *recorder) mintToken(room string) (string, error) {
	no, yes := false, true
	return rc.minter.Mint(purpleume.TokenOptions{
		Room:     room,
		Identity: rc.identity,
		Name:     "Notetaker", // shown in everyone's list of participants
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
// empty for idle, or until the room ends.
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
	r, err := rtc.Connect(ctx, token, &rtc.Options{Subscribe: rtc.SubscribeAudio, GetToken: mint, OnEvent: rec.onEvent})
	if err != nil {
		cancel()
		_ = os.Remove(rec.dir)
		return nil, err
	}
	rc.announce(room, true, rec.ID)
	go rc.run(session, r, rec)
	return rec, nil
}

// run waits for stop, an empty room or the end of the room, then leaves and
// closes the files.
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
	if err := rec.finish(time.Now()); err != nil {
		log.Printf("%s: finishing: %v", rec.ID, err)
	}
	rc.announce(rec.Room, false, rec.ID)
	log.Printf("%s: left, %d speaker(s) in %s; writing the notes", rec.ID, len(rec.Speakers), rec.dir)
	rc.mu.Lock()
	delete(rc.active, rec.Room) // the room may get a notetaker again while these notes are written
	rc.mu.Unlock()
	close(rec.done)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
	defer cancel()
	err := rc.writeNotes(ctx, rec)
	if serr := rec.setNotes(err); serr != nil {
		log.Printf("%s: %v", rec.ID, serr)
	}
	if err != nil {
		log.Printf("%s: no notes: %v", rec.ID, err)
		return
	}
	log.Printf("%s: notes written to %s", rec.ID, filepath.Join(rec.dir, "notes.md"))
}

// stopRoom ends the recording of a room and waits until its files are closed.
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

// stopAll ends every recording, on shutdown.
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

// announce tells every page in the room that the notetaker started or
// stopped listening, with a message from the server on the topic
// "notetaker". A page shows it next to the call; the notetaker is also in
// everyone's participant list.
func (rc *recorder) announce(room string, on bool, id string) {
	payload, _ := json.Marshal(map[string]any{"listening": on, "id": id})
	if err := rc.send(room, "notetaker", string(payload)); err != nil {
		rc.logf("%s: could not send the notetaker message: %v", id, err)
	}
}

// sendREST sends a message into a room with the REST API
// (POST /v1/rooms/{room}/messages), to everyone connected with messages.
func (rc *recorder) sendREST(room, topic, payload string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return rc.client.Rooms.SendMessage(ctx, room, purpleume.SendMessageRequest{Payload: payload, Topic: topic}, nil)
}
