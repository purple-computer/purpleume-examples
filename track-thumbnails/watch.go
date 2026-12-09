package main

import (
	"context"
	"log"
	"sync"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
	"github.com/purple-computer/purpleume-go-sdk/rtc"
)

// rank orders the videos a thumbnail can come from: a screen share shows what
// the room is about, then a camera.
func rank(pub *rtc.Publication) int {
	if pub == nil || pub.Kind() != rtc.KindVideo {
		return 0
	}
	if pub.Source() == rtc.SourceScreen {
		return 2
	}
	return 1
}

// best picks the video to show among everyone's publications, nil if none.
func best(participants []*rtc.Participant) *rtc.Publication {
	var pick *rtc.Publication
	for _, p := range participants {
		for _, pub := range p.Publications() {
			if rank(pub) > rank(pick) {
				pick = pub
			}
		}
	}
	return pick
}

// watcher is the thumbnail participant of one room. It receives one video
// at a time, the lowest simulcast layer, and nothing else.
type watcher struct {
	room   string
	every  time.Duration
	decode decoder
	thumbs *thumbs

	mu     sync.Mutex
	chosen *rtc.Publication
}

// purpleume:excerpt start
// onEvent subscribes to one video in the room (a screen share, else the first camera) and nothing else
// (Subscribe: rtc.SubscribeNone), and moves to another when it ends.
func (w *watcher) onEvent(room *rtc.Room, ev rtc.Event) {
	switch ev := ev.(type) {
	case rtc.TrackPublished, rtc.TrackUnpublished, rtc.ParticipantLeft:
		w.choose(room)
	case rtc.TrackSubscribed:
		w.mu.Lock()
		mine := ev.Publication == w.chosen
		w.mu.Unlock()
		if !mine {
			room.Unsubscribe(ev.Publication)
			return
		}
		// A thumbnail of 320 pixels needs only the smallest layer.
		_ = ev.Publication.SetQuality(rtc.QualityLow)
		go w.grab(ev.Track, ev.Participant.Identity())
	case rtc.TrackModerationChanged, rtc.ModerationChanged:
		w.mu.Lock()
		hidden := w.chosen != nil && w.chosen.Concealed()
		w.mu.Unlock()
		if hidden {
			w.thumbs.remove(w.room) // never show a flagged picture in the lobby
		}
	}
}

// purpleume:excerpt end

// choose moves the subscription to the best video in the room, if that changed.
func (w *watcher) choose(room *rtc.Room) {
	w.mu.Lock()
	pick := best(room.Participants())
	if pick == w.chosen {
		w.mu.Unlock()
		return
	}
	if w.chosen != nil {
		room.Unsubscribe(w.chosen)
	}
	w.chosen = pick
	w.mu.Unlock()
	if pick == nil {
		w.thumbs.remove(w.room) // nobody shows video any more
		return
	}
	go func() { // Subscribe waits for the server: not on the event goroutine
		if _, err := room.Subscribe(context.Background(), pick); err != nil {
			log.Printf("%s: cannot receive %s: %v", w.room, pick.SID(), err)
		}
	}()
}

// grab reads the track until it ends and turns a keyframe into a thumbnail
// every interval. Reading goes on between thumbnails, so the SDK's buffer
// never overflows and the next keyframe can be decoded.
func (w *watcher) grab(track *rtc.RemoteTrack, identity string) {
	ctx := context.Background()
	var params paramSets
	due := time.Now() // the first thumbnail as soon as possible
	var asked time.Time
	for {
		s, err := track.ReadSample(ctx)
		if err != nil {
			return // io.EOF: unsubscribed, unpublished, or the room ended
		}
		now := time.Now()
		if track.Codec() == rtc.CodecH264 && s.Keyframe {
			s.Data = params.complete(s.Data)
		}
		if now.Before(due) {
			continue
		}
		if !s.Keyframe {
			// Ask the publisher for a keyframe, at most once a second.
			if now.Sub(asked) > time.Second {
				asked = now
				_ = track.RequestKeyframe()
			}
			continue
		}
		if track.Publication().Concealed() {
			w.thumbs.remove(w.room)
			due = now.Add(w.every)
			continue
		}
		dctx, cancel := context.WithTimeout(ctx, 10*time.Second)
		jpeg, err := w.decode(dctx, track.Codec(), s.Data)
		cancel()
		if err != nil {
			log.Printf("%s: %v", w.room, err)
			due = now.Add(w.every)
			continue
		}
		if err := w.thumbs.put(w.room, identity, jpeg, now); err != nil {
			log.Printf("%s: saving the thumbnail: %v", w.room, err)
		}
		due = now.Add(w.every)
	}
}

// service looks for open rooms and runs a watcher in each one whose name has
// the prefix, while somebody else is in it.
type service struct {
	client     *purpleume.Client
	minter     *purpleume.TokenMinter
	prefix     string
	identity   string
	resolution string
	every      time.Duration
	poll       time.Duration
	idle       time.Duration
	decode     decoder
	thumbs     *thumbs

	mu       sync.Mutex
	watching map[string]bool
}

// mintToken mints the watcher's token. The grants are written out: a token
// without grants allows everything. It receives and does nothing else.
func (s *service) mintToken(room string) (string, error) {
	no, yes := false, true
	return s.minter.Mint(purpleume.TokenOptions{
		Room:     room,
		Identity: s.identity,
		Name:     "Thumbnails",
		TTL:      10 * time.Minute,
		Grants: &purpleume.Grants{
			Publish:   &no,
			Subscribe: &yes,
			Sources:   []purpleume.TrackSource{},
			Message:   &no,
		},
		// The first participant fixes the room's maximum resolution.
		MaxResolution: purpleume.Resolution(s.resolution),
	})
}

// wanted is the open rooms to watch: the prefix, and somebody in it other
// than the watcher. A room the watcher is the last one in is left alone.
func wanted(rooms []purpleume.Room, prefix string, watching map[string]bool) []purpleume.Room {
	var out []purpleume.Room
	for _, r := range rooms {
		if len(r.Name) < len(prefix) || r.Name[:len(prefix)] != prefix {
			continue
		}
		others := r.ParticipantCount
		if watching[r.Name] {
			others-- // the watcher itself
		}
		if others > 0 && !watching[r.Name] {
			out = append(out, r)
		}
	}
	return out
}

// run lists the open rooms every poll interval and starts watchers.
func (s *service) run(ctx context.Context) {
	for {
		var rooms []purpleume.Room
		var err error
		for r, e := range s.client.Rooms.ListAll(ctx, nil) {
			if e != nil {
				err = e
				break
			}
			rooms = append(rooms, r)
		}
		if err != nil && ctx.Err() == nil {
			log.Printf("listing rooms: %v", err)
		}
		s.mu.Lock()
		todo := wanted(rooms, s.prefix, s.watching)
		for _, r := range todo {
			s.watching[r.Name] = true
		}
		s.thumbs.setCounts(rooms, s.watching)
		s.mu.Unlock()
		for _, r := range todo {
			go s.watch(ctx, r.Name)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(s.poll):
		}
	}
}

// watch joins one room and stays while anybody else is in it.
func (s *service) watch(ctx context.Context, name string) {
	defer func() {
		s.mu.Lock()
		delete(s.watching, name)
		s.mu.Unlock()
	}()
	w := &watcher{room: name, every: s.every, decode: s.decode, thumbs: s.thumbs}
	mint := func(context.Context) (string, error) { return s.mintToken(name) }
	token, err := mint(ctx)
	if err != nil {
		log.Printf("%s: %v", name, err)
		return
	}
	room, err := rtc.Connect(ctx, token, &rtc.Options{Subscribe: rtc.SubscribeNone, GetToken: mint, OnEvent: w.onEvent})
	if err != nil {
		log.Printf("%s: cannot join: %v", name, err)
		return
	}
	log.Printf("%s: watching", name)
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	emptySince := time.Now()
	for {
		select {
		case <-ctx.Done():
			_ = room.Close()
			return
		case <-room.Done():
			s.thumbs.remove(name)
			return
		case <-tick.C:
			if len(room.Participants()) > 0 {
				emptySince = time.Now()
			} else if time.Since(emptySince) >= s.idle {
				_ = room.Close()
				s.thumbs.remove(name)
				log.Printf("%s: empty, left", name)
				return
			}
		}
	}
}
