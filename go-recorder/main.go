// Command go-recorder joins a purpleUMe room and writes every track it
// receives to a file of its own, until the room is empty or the program is
// stopped with Ctrl+C:
//
//	go run . -room standup -dir recordings
//
// It runs on your server and mints its own token with the API key secret.
// See README.md.
package main

import (
	"bufio"
	"context"
	"errors"
	"flag"
	"log"
	"os"
	"os/signal"
	"strings"
	"sync"
	"syscall"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
	"github.com/purple-computer/purpleume-go-sdk/rtc"
)

func main() {
	log.SetFlags(log.Ltime)
	room := flag.String("room", "", "name of the room to record (required)")
	identity := flag.String("identity", "recorder", "identity of the recorder in the room; the others see it")
	dir := flag.String("dir", "recordings", "directory for the files")
	idle := flag.Duration("idle", time.Minute, "leave after the room has had nobody else in it for this long")
	flag.Parse()

	loadDotEnv(".env")
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := run(ctx, *room, *identity, *dir, *idle); err != nil {
		log.Fatal(err)
	}
}

func run(ctx context.Context, roomName, identity, dir string, idle time.Duration) error {
	secret := os.Getenv("PURPLEUME_API_SECRET")
	if secret == "" {
		return errors.New("set PURPLEUME_API_SECRET in .env (see .env.example)")
	}
	if roomName == "" {
		return errors.New("-room is required")
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}

	// The token is minted here: this program runs on your server, which has
	// the secret anyway. GetToken mints a fresh one when the SDK has to
	// connect again after this one has expired.
	minter := purpleume.NewTokenMinter(secret)
	no, yes := false, true
	mint := func(context.Context) (string, error) {
		return minter.Mint(purpleume.TokenOptions{
			Room:     roomName,
			Identity: identity,
			Name:     "Recorder", // shown in everyone's list of participants
			TTL:      600 * time.Second,
			// Written out: a token without grants allows everything. The
			// recorder receives; it cannot publish or send messages.
			Grants: &purpleume.Grants{
				Publish:   &no,
				Subscribe: &yes,
				Sources:   []purpleume.TrackSource{},
				Message:   &no,
			},
		})
	}
	token, err := mint(ctx)
	if err != nil {
		return err
	}

	var (
		files sync.WaitGroup
		start = time.Now() // every file counts from here, so they line up
	)
	room, err := rtc.Connect(ctx, token, &rtc.Options{
		GetToken: mint,
		OnEvent: func(room *rtc.Room, ev rtc.Event) {
			switch ev := ev.(type) {
			case rtc.TrackSubscribed:
				if ev.Track.Kind() == rtc.KindVideo {
					// Ask for the largest layer of a simulcast camera. The
					// server still sends a smaller one when the network needs it.
					_ = ev.Publication.SetQuality(rtc.QualityHigh)
				}
				files.Add(1)
				go func() {
					defer files.Done()
					if err := recordTrack(dir, ev, start); err != nil {
						log.Printf("%s: %v", describeTrack(ev.Participant, ev.Publication), err)
					}
				}()
			case rtc.ModerationChanged:
				// recordTrack checks Concealed for every frame; this is the log.
				// With the action "block" no frames arrive at all meanwhile.
				log.Printf("%s: moderation %s (%s, action %s), concealed: %t",
					describeTrack(ev.Participant, ev.Publication), ev.State, ev.Category, ev.Action, ev.Publication.Concealed())
			case rtc.TrackModerationChanged:
				log.Printf("%s: moderation %s %s, concealed: %t",
					describeTrack(ev.Participant, ev.Publication), ev.Moderation.State, ev.Moderation.Reason, ev.Publication.Concealed())
			case rtc.ParticipantJoined:
				log.Printf("%s joined", ev.Participant.Identity())
			case rtc.ParticipantLeft:
				log.Printf("%s left (%s)", ev.Participant.Identity(), ev.Reason)
			case rtc.SubscriptionFailed:
				log.Printf("%s: not received: %v", describeTrack(ev.Participant, ev.Publication), ev.Err)
			case rtc.Reconnecting:
				log.Printf("reconnecting (attempt %d)", ev.Attempt)
			case rtc.Reconnected:
				log.Printf("reconnected")
			case rtc.Disconnected:
				log.Printf("left the room: %s", ev.Reason)
			}
		},
	})
	if err != nil {
		return err
	}
	log.Printf("recording room %s as %s into %s; stop with Ctrl+C", room.Name(), identity, dir)

	// The recorder is a participant: while it stays, the room stays open and
	// its minutes count. Leave once everybody else has gone.
	tick := time.NewTicker(5 * time.Second)
	defer tick.Stop()
	emptySince := time.Now()
wait:
	for {
		select {
		case <-ctx.Done():
			log.Printf("stopping")
			break wait
		case <-room.Done():
			break wait
		case <-tick.C:
			if len(room.Participants()) > 0 {
				emptySince = time.Now()
			} else if time.Since(emptySince) >= idle {
				log.Printf("nobody else has been in the room for %s", idle)
				break wait
			}
		}
	}
	_ = room.Close() // ends every track, so each recordTrack closes its file
	files.Wait()
	return room.Err()
}

func describeTrack(p *rtc.Participant, pub *rtc.Publication) string {
	return p.Identity() + " " + string(pub.Source()) + " " + string(pub.Kind())
}

// loadDotEnv sets the variables of a .env file that are not set already.
// A missing file is fine: the variables can come from the environment.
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
