package main

import (
	"context"
	"errors"
	"log"
	"slices"
	"strings"
	"sync"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
	"github.com/purple-computer/purpleume-go-sdk/rtc"
)

// stagePrefix starts the identity of every relayed speaker in the audience
// rooms: "stage:ana" is ana from the stage. Pages put those participants in
// the stage area.
const stagePrefix = "stage:"

// relayIdentity is the relay's identity in the stage room.
const relayIdentity = "stage-relay"

// relay forwards the stage room's speakers into every audience room. Each
// speaker gets a connection of their own in each audience room, because a
// participant publishes at most one track per source: two speakers'
// cameras need two participants.
type relay struct {
	cfg    config
	minter *purpleume.TokenMinter

	mu       sync.Mutex
	speakers map[string]*speaker // by stage identity
}

// speaker is one stage participant's presence in the audience rooms.
type speaker struct {
	identity string
	rooms    []*rtc.Room // one per audience room, in the order of cfg.audience
	ready    chan struct{}
	err      error
}

// stageToken: the relay receives in the stage and publishes nothing there.
func (r *relay) stageToken(context.Context) (string, error) {
	return r.minter.Mint(purpleume.TokenOptions{
		Room:     r.cfg.stage,
		Identity: relayIdentity,
		Name:     "Relay to the audience rooms",
		TTL:      10 * time.Minute,
		Grants: &purpleume.Grants{
			Publish:   purpleume.Ptr(false),
			Subscribe: purpleume.Ptr(true),
			Sources:   []purpleume.TrackSource{},
			Message:   purpleume.Ptr(false),
		},
		MaxResolution: r.cfg.resolution,
	})
}

// audienceToken: a speaker's stand-in in an audience room publishes the
// relayed sources and receives nothing, so it costs no downlink.
func (r *relay) audienceToken(room, identity, name string) func(context.Context) (string, error) {
	return func(context.Context) (string, error) {
		return r.minter.Mint(purpleume.TokenOptions{
			Room:     room,
			Identity: stagePrefix + identity,
			Name:     name,
			TTL:      10 * time.Minute,
			Grants: &purpleume.Grants{
				Publish:   purpleume.Ptr(true),
				Subscribe: purpleume.Ptr(false),
				Sources:   r.cfg.sources,
				Message:   purpleume.Ptr(false),
			},
			MaxResolution: r.cfg.resolution,
		})
	}
}

// session joins the stage and relays until ctx ends or the stage has been
// empty for cfg.idle.
func (r *relay) session(ctx context.Context) error {
	r.mu.Lock()
	r.speakers = map[string]*speaker{}
	r.mu.Unlock()
	defer r.closeAll()

	token, err := r.stageToken(ctx)
	if err != nil {
		return err
	}
	var forwarding sync.WaitGroup
	// purpleume:excerpt start
	stage, err := rtc.Connect(ctx, token, &rtc.Options{
		GetToken: r.stageToken,
		OnEvent: func(room *rtc.Room, ev rtc.Event) {
			switch ev := ev.(type) {
			case rtc.TrackSubscribed:
				if !r.cfg.relays(ev.Publication.Source()) {
					room.Unsubscribe(ev.Publication)
					return
				}
				if ev.Track.Kind() == rtc.KindVideo {
					// The largest layer of a simulcast camera: the audience
					// rooms receive it as one layer.
					_ = ev.Publication.SetQuality(rtc.QualityHigh)
				}
				forwarding.Add(1)
				go func() {
					defer forwarding.Done()
					sp, err := r.speaker(ctx, ev.Participant)
					if err != nil {
						log.Printf("%s: cannot enter the audience rooms: %v", ev.Participant.Identity(), err)
						return
					}
					forward(ctx, ev.Publication.Source(), ev.Track, sp.rooms)
				}()
			case rtc.ParticipantJoined:
				log.Printf("stage: %s joined", ev.Participant.Identity())
			case rtc.ParticipantLeft:
				log.Printf("stage: %s left (%s)", ev.Participant.Identity(), ev.Reason)
				r.drop(ev.Participant.Identity())
			case rtc.Disconnected:
				log.Printf("left the stage: %s", ev.Reason)
			}
		},
	})
	// purpleume:excerpt end
	if err != nil {
		return err
	}
	log.Printf("relaying %s to %s", r.cfg.stage, strings.Join(r.cfg.audience, ", "))

	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	emptySince := time.Now()
wait:
	for {
		select {
		case <-ctx.Done():
			break wait
		case <-stage.Done():
			break wait
		case <-tick.C:
			if len(stage.Participants()) > 0 {
				emptySince = time.Now()
			} else if time.Since(emptySince) >= r.cfg.idle {
				log.Printf("nobody has been on the stage for %s", r.cfg.idle)
				break wait
			}
		}
	}
	_ = stage.Close() // ends every stage track, so each forward returns
	forwarding.Wait()
	if err := stage.Err(); err != nil && ctx.Err() == nil {
		return err
	}
	return nil
}

// speaker returns the speaker's connections to the audience rooms, opening
// them on the first track of that speaker. Their camera and microphone
// arrive at about the same moment; the second waits for the first.
func (r *relay) speaker(ctx context.Context, p *rtc.Participant) (*speaker, error) {
	r.mu.Lock()
	sp := r.speakers[p.Identity()]
	if sp == nil {
		sp = &speaker{identity: p.Identity(), ready: make(chan struct{})}
		r.speakers[p.Identity()] = sp
		r.mu.Unlock()
		name := p.Name()
		if name == "" {
			name = p.Identity()
		}
		for _, room := range r.cfg.audience {
			mint := r.audienceToken(room, p.Identity(), name)
			token, err := mint(ctx)
			if err == nil {
				var conn *rtc.Room
				conn, err = rtc.Connect(ctx, token, &rtc.Options{GetToken: mint, Subscribe: rtc.SubscribeNone})
				if err == nil {
					sp.rooms = append(sp.rooms, conn)
				}
			}
			if err != nil {
				sp.err = errors.Join(sp.err, err)
			}
		}
		if len(sp.rooms) > 0 {
			sp.err = nil // relay to the rooms that worked; the log has the rest
		}
		close(sp.ready)
		log.Printf("%s: in %d audience room(s) as %s%s", p.Identity(), len(sp.rooms), stagePrefix, p.Identity())
	} else {
		r.mu.Unlock()
	}
	select {
	case <-sp.ready:
		return sp, sp.err
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

// drop takes a speaker who left the stage out of the audience rooms.
func (r *relay) drop(identity string) {
	r.mu.Lock()
	sp := r.speakers[identity]
	delete(r.speakers, identity)
	r.mu.Unlock()
	if sp != nil {
		go func() {
			<-sp.ready
			for _, conn := range sp.rooms {
				_ = conn.Close()
			}
		}()
	}
}

func (r *relay) closeAll() {
	r.mu.Lock()
	ids := make([]string, 0, len(r.speakers))
	for id := range r.speakers {
		ids = append(ids, id)
	}
	r.mu.Unlock()
	for _, id := range ids {
		r.drop(id)
	}
}

// forward copies one stage track into a track of the same source in each
// audience room, frame by frame, without decoding, until the stage track
// ends. A local track is published in one room only, so each room gets its
// own, all written with the same frames.
func forward(ctx context.Context, source rtc.Source, in *rtc.RemoteTrack, rooms []*rtc.Room) {
	// The codec of a video track is known once its first packet has come.
	first, err := in.ReadSample(ctx)
	if err != nil {
		return
	}
	asks := &keyframeAsks{}
	var outs []*rtc.LocalTrack
	for _, room := range rooms {
		out, err := rtc.NewLocalTrack(rtc.LocalTrackOptions{
			Source: source,
			Codec:  in.Codec(),
			// Somebody in an audience room needs a picture to start from:
			// ask the speaker's browser for one, at most once a second.
			OnKeyframeRequest: func() {
				if asks.allow(time.Now()) {
					_ = in.RequestKeyframe()
				}
			},
		})
		if err != nil {
			log.Printf("%s: %v", source, err)
			return
		}
		pctx, cancel := context.WithTimeout(ctx, 15*time.Second)
		_, err = room.Publish(pctx, out)
		cancel()
		if err != nil {
			log.Printf("%s: not published in %s: %v", source, room.Name(), err)
			continue
		}
		defer func() { _ = room.Unpublish(out) }()
		outs = append(outs, out)
	}

	gate := videoGate{video: in.Kind() == rtc.KindVideo, waiting: true}
	for s := first; ; {
		write, ask := gate.next(s.Keyframe, s.Lost)
		if ask && asks.allow(time.Now()) {
			_ = in.RequestKeyframe()
		}
		if write {
			d := s.Duration
			if d <= 0 {
				d = 33 * time.Millisecond // the first frame of a track has no estimate yet
			}
			for _, out := range outs {
				if err := out.WriteSample(s.Data, d); err != nil {
					log.Printf("%s: %v", source, err)
				}
			}
		}
		if s, err = in.ReadSample(ctx); err != nil {
			return // io.EOF: unpublished, left, or the relay left the stage
		}
	}
}

// videoGate decides which frames to pass on: after a loss, a decoder needs a
// keyframe, so frames wait until one comes. Audio always passes.
type videoGate struct {
	video, waiting bool
}

// next reports whether to write a frame and whether to ask for a keyframe.
func (g *videoGate) next(keyframe bool, lost int) (write, ask bool) {
	if !g.video {
		return true, false
	}
	if lost > 0 {
		g.waiting = true
	}
	if g.waiting && keyframe {
		g.waiting = false
	}
	return !g.waiting, g.waiting
}

// keyframeAsks lets a keyframe request through at most once a second.
type keyframeAsks struct {
	mu   sync.Mutex
	last time.Time
}

func (k *keyframeAsks) allow(now time.Time) bool {
	k.mu.Lock()
	defer k.mu.Unlock()
	if now.Sub(k.last) < time.Second {
		return false
	}
	k.last = now
	return true
}

// relays reports whether a source is relayed.
func (c config) relays(s rtc.Source) bool {
	return slices.ContainsFunc(c.sources, func(t purpleume.TrackSource) bool { return string(t) == string(s) })
}
