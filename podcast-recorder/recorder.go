package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
	"github.com/purple-computer/purpleume-go-sdk/rtc"
)

// recorderIdentity is the recorder's identity in every room. Pages leave it
// out of the list of speakers.
const recorderIdentity = "recorder"

// statusTopic carries {"recording": true|false} to everyone in the room.
const statusTopic = "recording"

// manifest describes one recording: when it started and a file per speaker
// segment. A speaker who drops and rejoins gets a second file with a later
// offset; an editor puts each file on the timeline at its offsetMs.
type manifest struct {
	Room      string     `json:"room"`
	ID        string     `json:"id"` // the directory of the recording
	StartedAt time.Time  `json:"startedAt"`
	StoppedAt time.Time  `json:"stoppedAt,omitzero"`
	Files     []fileInfo `json:"files"`
}

type fileInfo struct {
	File       string `json:"file"`
	Identity   string `json:"identity"`
	Name       string `json:"name,omitempty"`
	OffsetMs   int64  `json:"offsetMs"`   // from StartedAt to the first packet
	DurationMs int64  `json:"durationMs"` // filled in when the file is closed
}

// recording is one running recording of one room.
type recording struct {
	dir    string
	cancel context.CancelFunc
	done   chan struct{}

	mu sync.Mutex
	m  manifest
}

// saveManifest writes manifest.json next to the files. It is written again
// whenever a file starts or ends, so it is right even if the program dies.
func (r *recording) saveManifest() {
	r.mu.Lock()
	b, err := json.MarshalIndent(r.m, "", "  ")
	r.mu.Unlock()
	if err == nil {
		err = os.WriteFile(filepath.Join(r.dir, "manifest.json"), b, 0o644)
	}
	if err != nil {
		log.Printf("manifest: %v", err)
	}
}

// recorderToken mints the recorder's token. The grants are written out: a
// token without grants allows everything. The recorder receives audio and
// sends messages (the recording indicator); it publishes nothing.
func recorderToken(minter *purpleume.TokenMinter, room string) (string, error) {
	return minter.Mint(purpleume.TokenOptions{
		Room:     room,
		Identity: recorderIdentity,
		Name:     "Recorder", // shown in everyone's list of participants
		TTL:      10 * time.Minute,
		Grants: &purpleume.Grants{
			Publish:   purpleume.Ptr(false),
			Subscribe: purpleume.Ptr(true),
			Sources:   []purpleume.TrackSource{},
			Message:   purpleume.Ptr(true),
		},
		// The same as the speakers' tokens: the first participant fixes the
		// room's maximum resolution, and a token with another one is refused.
		MaxResolution: purpleume.ResolutionAudio,
	})
}

// start joins the room and records until stop, the context ends, or nobody
// else has been in the room for idle.
func start(ctx context.Context, minter *purpleume.TokenMinter, base, room string, idle time.Duration) (*recording, error) {
	begun := time.Now().UTC()
	id := begun.Format("20060102-150405")
	dir := filepath.Join(base, room, id)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	rec := &recording{dir: dir, done: make(chan struct{}), m: manifest{Room: room, ID: id, StartedAt: begun, Files: []fileInfo{}}}
	rec.saveManifest()

	mint := func(context.Context) (string, error) { return recorderToken(minter, room) }
	token, err := mint(ctx)
	if err != nil {
		return nil, err
	}
	var files sync.WaitGroup
	// purpleume:excerpt start
	call, err := rtc.Connect(ctx, token, &rtc.Options{
		GetToken:  mint,
		Subscribe: rtc.SubscribeAudio, // a podcast needs no video
		Messages:  true,               // for the recording indicator
		OnEvent: func(r *rtc.Room, ev rtc.Event) {
			switch ev := ev.(type) {
			case rtc.TrackSubscribed:
				if ev.Publication.Source() != rtc.SourceMicrophone {
					r.Unsubscribe(ev.Publication)
					return
				}
				files.Add(1)
				go func() {
					defer files.Done()
					if err := rec.recordSpeaker(ev.Participant, ev.Track); err != nil {
						log.Printf("%s: %v", ev.Participant.Identity(), err)
					}
				}()
			case rtc.ParticipantJoined:
				// Someone who joins later learns that the room is being recorded.
				go sendStatus(r, true, ev.Participant.Identity())
			case rtc.ParticipantLeft:
				log.Printf("%s left (%s)", ev.Participant.Identity(), ev.Reason)
			case rtc.Disconnected:
				log.Printf("recorder left %s: %s", room, ev.Reason)
			}
		},
	})
	// purpleume:excerpt end
	if err != nil {
		return nil, err
	}
	log.Printf("recording %s into %s", room, dir)
	go sendStatus(call, true)

	ctx, rec.cancel = context.WithCancel(context.WithoutCancel(ctx))
	go func() {
		defer close(rec.done)
		// The recorder is a participant: while it stays, the room stays open
		// and its minutes count. Leave once everybody else has gone.
		tick := time.NewTicker(time.Second)
		defer tick.Stop()
		emptySince := time.Now()
	wait:
		for {
			select {
			case <-ctx.Done():
				break wait
			case <-call.Done():
				break wait
			case <-tick.C:
				if len(speakers(call)) > 0 {
					emptySince = time.Now()
				} else if time.Since(emptySince) >= idle {
					log.Printf("%s: nobody else has been in the room for %s", room, idle)
					break wait
				}
			}
		}
		sendStatus(call, false)
		_ = call.Close() // ends every track, so each file is closed
		files.Wait()
		rec.mu.Lock()
		rec.m.StoppedAt = time.Now().UTC()
		rec.mu.Unlock()
		rec.saveManifest()
		log.Printf("stopped recording %s", room)
	}()
	return rec, nil
}

// stop ends the recording and waits until every file is closed.
func (r *recording) stop() {
	r.cancel()
	<-r.done
}

// speakers are the participants other than the recorder.
func speakers(r *rtc.Room) []*rtc.Participant {
	return slices.DeleteFunc(r.Participants(), func(p *rtc.Participant) bool { return p.Identity() == recorderIdentity })
}

// sendStatus tells the room, or the identities given, whether it is being
// recorded. Messages are not stored: someone who has just joined may not
// have their messages connection open yet, so a message to them is sent
// again until it reaches them, for up to 15 seconds.
func sendStatus(r *rtc.Room, on bool, to ...string) {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	payload := fmt.Sprintf(`{"recording":%t}`, on)
	for {
		// The recorder's own messages connection opens right after joining.
		for r.MessagesState() == rtc.MessagesConnecting && ctx.Err() == nil {
			time.Sleep(100 * time.Millisecond)
		}
		sent, err := r.SendMessage(ctx, payload, &rtc.MessageOptions{Topic: statusTopic, To: to})
		switch {
		case err != nil:
			log.Printf("recording status not sent: %v", err)
			return
		case sent.Recipients > 0 || len(to) == 0:
			return
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Second):
		}
	}
}

// recordSpeaker writes one microphone track to a file of its own until the
// track ends: the speaker left or muted for good, or the recorder left.
func (r *recording) recordSpeaker(p *rtc.Participant, track *rtc.RemoteTrack) error {
	if track.Codec() != rtc.CodecOpus {
		return fmt.Errorf("codec %q is not recorded", track.Codec())
	}
	ctx := context.Background()
	first, err := track.ReadSample(ctx)
	if err != nil {
		return nil // ended before any audio
	}
	offset := time.Since(r.m.StartedAt) // StartedAt is never written again
	name := fileName(offset, p.Identity())
	f, err := os.Create(filepath.Join(r.dir, name))
	if err != nil {
		return err
	}
	defer f.Close()
	ogg, err := newOggOpus(f, uint32(offset.Milliseconds()))
	if err != nil {
		return err
	}
	r.mu.Lock()
	r.m.Files = append(r.m.Files, fileInfo{File: name, Identity: p.Identity(), Name: p.Name(), OffsetMs: offset.Milliseconds()})
	index := len(r.m.Files) - 1
	r.mu.Unlock()
	r.saveManifest()
	log.Printf("%s: writing %s", p.Identity(), name)

	s := first
	for {
		if err := ogg.write(s.Data, s.Timestamp); err != nil {
			return err
		}
		if s, err = track.ReadSample(ctx); err != nil {
			break // io.EOF: the track ended
		}
	}
	if err := ogg.close(); err != nil {
		return err
	}
	r.mu.Lock()
	r.m.Files[index].DurationMs = ogg.duration().Milliseconds()
	r.mu.Unlock()
	r.saveManifest()
	log.Printf("%s: closed %s (%s)", p.Identity(), name, ogg.duration().Round(time.Second))
	return f.Close()
}

var unsafeChars = regexp.MustCompile(`[^A-Za-z0-9_-]+`)

// fileName is "<offset in ms>-<identity>.ogg", for example
// "0008341-ana-1f3c.ogg": sorted by name, the files are in order of start.
func fileName(offset time.Duration, identity string) string {
	id := strings.Trim(unsafeChars.ReplaceAllString(identity, "_"), "_")
	if id == "" {
		id = "speaker"
	}
	return fmt.Sprintf("%07d-%s.ogg", offset.Milliseconds(), id)
}
