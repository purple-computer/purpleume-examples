package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"slices"
	"sync"
	"time"

	"github.com/coder/websocket"
	purpleume "github.com/purple-computer/purpleume-go-sdk"
	"github.com/purple-computer/purpleume-go-sdk/rtc"
)

// meterIdentity is the participant this service adds to each room. The apps
// leave it out of their grid.
const meterIdentity = "speaker-meter"

// meters keeps one meter per room that has people in it.
type meters struct {
	ctx           context.Context
	minter        *purpleume.TokenMinter
	thresholdKbps float64
	idle          time.Duration
	logLevels     bool

	mu    sync.Mutex
	rooms map[string]*meter
}

// meter is this service in one room: it hears every microphone, decides who
// is speaking, and tells the room's WebSockets when that changes.
type meter struct {
	name      string
	detector  *Detector
	logLevels bool

	mu      sync.Mutex
	clients map[*websocket.Conn]bool
	last    []byte // the last message, for clients that connect later
}

// ensure starts the meter of room unless it runs already. Called for every
// token and every WebSocket, so a meter that left an empty room comes back
// with the next person.
func (m *meters) ensure(room string) *meter {
	m.mu.Lock()
	defer m.mu.Unlock()
	if mt := m.rooms[room]; mt != nil {
		return mt
	}
	mt := &meter{name: room, detector: NewDetector(m.thresholdKbps), logLevels: m.logLevels, clients: map[*websocket.Conn]bool{}, last: message(nil)}
	m.rooms[room] = mt
	go func() {
		if err := m.run(mt); err != nil && m.ctx.Err() == nil {
			log.Printf("%s: %v", room, err)
		}
		m.mu.Lock()
		delete(m.rooms, room)
		m.mu.Unlock()
		mt.publish(nil) // no meter, no highlight
	}()
	return mt
}

// run joins the room and stays until nobody else has been in it for m.idle.
func (m *meters) run(mt *meter) error {
	no, yes := false, true
	mint := func(context.Context) (string, error) {
		return m.minter.Mint(purpleume.TokenOptions{
			Room:     mt.name,
			Identity: meterIdentity,
			Name:     "Speaker meter",
			TTL:      10 * time.Minute,
			// It listens: it publishes nothing and sends no messages.
			Grants: &purpleume.Grants{Publish: &no, Subscribe: &yes, Sources: []purpleume.TrackSource{}, Message: &no},
		})
	}
	token, err := mint(m.ctx)
	if err != nil {
		return err
	}
	// purpleume:excerpt start
	room, err := rtc.Connect(m.ctx, token, &rtc.Options{
		GetToken:  mint,
		Subscribe: rtc.SubscribeAudio, // microphones only, no video
		OnEvent: func(_ *rtc.Room, ev rtc.Event) {
			switch ev := ev.(type) {
			case rtc.TrackSubscribed:
				if ev.Publication.Source() == rtc.SourceMicrophone {
					go mt.listen(m.ctx, ev.Participant.Identity(), ev.Track)
				}
			case rtc.ParticipantLeft:
				if mt.detector.Remove(ev.Participant.Identity()) {
					mt.publish(mt.detector.Speaking())
				}
			}
		},
	})
	// purpleume:excerpt end
	if err != nil {
		return err
	}
	defer room.Close()
	log.Printf("%s: listening", mt.name)

	tick := time.NewTicker(200 * time.Millisecond)
	defer tick.Stop()
	emptySince := time.Now()
	for {
		select {
		case <-m.ctx.Done():
			return nil
		case <-room.Done():
			return room.Err()
		case now := <-tick.C:
			// A muted microphone sends nothing: end its speaking.
			if mt.detector.Tick(now) {
				mt.publish(mt.detector.Speaking())
			}
			if len(room.Participants()) > 0 {
				emptySince = now
			} else if now.Sub(emptySince) >= m.idle {
				log.Printf("%s: empty, leaving", mt.name)
				return nil
			}
		}
	}
}

// listen reads one microphone's Opus packets until the track ends. Only the
// size and the duration of each packet are used.
func (mt *meter) listen(ctx context.Context, identity string, track *rtc.RemoteTrack) {
	var bytes int
	var since time.Time
	for {
		s, err := track.ReadSample(ctx)
		if err != nil {
			if mt.detector.Remove(identity) {
				mt.publish(mt.detector.Speaking())
			}
			if !errors.Is(err, io.EOF) && ctx.Err() == nil {
				log.Printf("%s: %s: %v", mt.name, identity, err)
			}
			return
		}
		now := time.Now()
		if mt.detector.Feed(identity, len(s.Data), s.Duration, now) {
			mt.publish(mt.detector.Speaking())
		}
		// LOG_LEVELS=1 logs each microphone's bitrate once a second, to choose
		// SPEAKING_KBPS for your users' microphones.
		if mt.logLevels {
			bytes += len(s.Data)
			if now.Sub(since) >= time.Second {
				if !since.IsZero() {
					log.Printf("%s: %s: %.1f kbit/s", mt.name, identity, float64(bytes*8)/now.Sub(since).Seconds()/1000)
				}
				bytes, since = 0, now
			}
		}
	}
}

// message is what the apps receive: {"speaking": ["user-...", ...]}.
func message(speaking []string) []byte {
	if speaking == nil {
		speaking = []string{}
	}
	b, _ := json.Marshal(map[string][]string{"speaking": speaking})
	return b
}

// publish sends the speakers to every WebSocket of the room.
func (mt *meter) publish(speaking []string) {
	msg := message(speaking)
	mt.mu.Lock()
	mt.last = msg
	clients := make([]*websocket.Conn, 0, len(mt.clients))
	for c := range mt.clients {
		clients = append(clients, c)
	}
	mt.mu.Unlock()
	for _, c := range clients {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		if err := c.Write(ctx, websocket.MessageText, msg); err != nil {
			c.CloseNow()
		}
		cancel()
	}
}

// handleWS is GET /ws?room=...: Authorization: Bearer <CALL_PASSCODE>, then
// a WebSocket that receives the room's speakers whenever they change.
func (s *service) handleWS(w http.ResponseWriter, r *http.Request) {
	if !s.passcodeOK(r) {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "wrong passcode"})
		return
	}
	room := r.URL.Query().Get("room")
	if !roomRE.MatchString(room) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "room: 3 to 64 lowercase letters, digits or dashes"})
		return
	}
	// The apps send no Origin header; a browser page from another site does,
	// and Accept refuses it.
	c, err := websocket.Accept(w, r, nil)
	if err != nil {
		return
	}
	mt := s.meters.ensure(room)
	mt.mu.Lock()
	mt.clients[c] = true
	first := slices.Clone(mt.last)
	mt.mu.Unlock()
	defer func() {
		mt.mu.Lock()
		delete(mt.clients, c)
		mt.mu.Unlock()
		c.CloseNow()
	}()
	ctx := c.CloseRead(r.Context()) // the apps send nothing
	if err := c.Write(ctx, websocket.MessageText, first); err != nil {
		return
	}
	<-ctx.Done()
}
