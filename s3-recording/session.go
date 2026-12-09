package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sort"
	"sync"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
	"github.com/purple-computer/purpleume-go-sdk/rtc"
)

// manifest is written next to the files of one session, as manifest.json. It
// is uploaded last: a session whose manifest is in the bucket is complete.
type manifest struct {
	Room      string      `json:"room"`
	Session   string      `json:"session"` // the folder in the bucket
	StartedAt time.Time   `json:"startedAt"`
	EndedAt   time.Time   `json:"endedAt"`
	Files     []trackFile `json:"files"`
}

// mintToken mints the recorder's connection token. The grants are written
// out: a token without grants allows everything. The recorder receives; it
// cannot publish or send messages.
func mintToken(minter *purpleume.TokenMinter, room, identity string) (string, error) {
	no, yes := false, true
	return minter.Mint(purpleume.TokenOptions{
		Room:     room,
		Identity: identity,
		Name:     "Recorder", // shown in everyone's list of participants
		TTL:      10 * time.Minute,
		Grants: &purpleume.Grants{
			Publish:   &no,
			Subscribe: &yes,
			Sources:   []purpleume.TrackSource{},
			Message:   &no,
		},
	})
}

// record joins the room, writes every track to dir until nobody else has been
// in the room for idle (or ctx ends), and returns the manifest of the files.
func (r *recorder) record(ctx context.Context, room, dir string) (*manifest, error) {
	mint := func(context.Context) (string, error) { return mintToken(r.minter, room, r.cfg.identity) }
	token, err := mint(ctx)
	if err != nil {
		return nil, err
	}
	start := time.Now()
	m := &manifest{Room: room, Session: sessionName(start), StartedAt: start.UTC()}
	var (
		mu     sync.Mutex
		tracks sync.WaitGroup
	)

	// purpleume:excerpt start
	conn, err := rtc.Connect(ctx, token, &rtc.Options{
		GetToken: mint, // a new token when the SDK reconnects after this one expired
		OnEvent: func(_ *rtc.Room, ev rtc.Event) {
			switch ev := ev.(type) {
			case rtc.TrackSubscribed:
				// Every track of the room, also those there before the recorder.
				if ev.Track.Kind() == rtc.KindVideo {
					_ = ev.Publication.SetQuality(rtc.QualityHigh) // the largest simulcast layer
				}
				tracks.Add(1)
				go func() {
					defer tracks.Done()
					f, err := recordTrack(dir, ev, start)
					if err != nil {
						log.Printf("%s: %v", describeTrack(ev.Participant, ev.Publication), err)
					}
					if f != nil {
						mu.Lock()
						m.Files = append(m.Files, *f)
						mu.Unlock()
					}
				}()
			case rtc.ParticipantJoined:
				log.Printf("%s: %s joined", room, ev.Participant.Identity())
			case rtc.ParticipantLeft:
				log.Printf("%s: %s left (%s)", room, ev.Participant.Identity(), ev.Reason)
			case rtc.Disconnected:
				log.Printf("%s: left the room: %s", room, ev.Reason)
			}
		},
	})
	if err != nil {
		return nil, err
	}
	r.announce(ctx, room, true)
	r.waitUntilEmpty(ctx, conn)
	r.announce(ctx, room, false)
	_ = conn.Close() // ends every track, so each recordTrack closes its file
	tracks.Wait()
	// purpleume:excerpt end

	m.EndedAt = time.Now().UTC()
	sort.Slice(m.Files, func(i, j int) bool { return m.Files[i].File < m.Files[j].File })
	if err := conn.Err(); err != nil && ctx.Err() == nil && len(m.Files) == 0 {
		return m, err
	}
	b, err := json.MarshalIndent(m, "", "  ")
	if err != nil {
		return m, err
	}
	return m, os.WriteFile(filepath.Join(dir, "manifest.json"), b, 0o644)
}

// waitUntilEmpty returns once nobody else has been in the room for idle, the
// recorder was disconnected, or ctx ends. While the recorder stays, the room
// stays open and its minutes count.
func (r *recorder) waitUntilEmpty(ctx context.Context, conn *rtc.Room) {
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	emptySince := time.Now()
	for {
		select {
		case <-ctx.Done():
			return
		case <-conn.Done():
			return
		case <-tick.C:
			if len(conn.Participants()) > 0 {
				emptySince = time.Now()
			} else if time.Since(emptySince) >= r.cfg.idle {
				log.Printf("%s: nobody else has been in the room for %s", conn.Name(), r.cfg.idle)
				return
			}
		}
	}
}

// announce tells the pages in the room that recording is on or off, with a
// message on the topic "recording". Pages that do not listen ignore it.
func (r *recorder) announce(ctx context.Context, room string, on bool) {
	if r.client == nil {
		return
	}
	payload := `{"recording":false}`
	if on {
		payload = `{"recording":true}`
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
	defer cancel()
	err := r.client.Rooms.SendMessage(ctx, room, purpleume.SendMessageRequest{Topic: "recording", Payload: payload}, nil)
	var apiErr *purpleume.APIError
	if err != nil && !(errors.As(err, &apiErr) && apiErr.Code == purpleume.CodeNotFound) {
		log.Printf("%s: could not announce the recording: %v", room, err)
	}
}

// sessionName is the folder of one session in the bucket: its start in UTC,
// sortable, for example 20261209T101500Z.
func sessionName(t time.Time) string { return t.UTC().Format("20060102T150405Z") }

// objectKey is where a file of a session goes in the bucket.
func objectKey(prefix, room, session, file string) string {
	return fmt.Sprintf("%s%s/%s/%s", prefix, room, session, file)
}
