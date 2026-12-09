package main

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"sync"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
	"github.com/purple-computer/purpleume-go-sdk/rtc"
)

// States of the service, as GET /api/broadcast reports them.
const (
	stateNotConfigured = "not_configured" // something in the configuration is missing; see error
	stateOff           = "off"            // the producer has not pressed Go live
	stateWaiting       = "waiting"        // Go live, but nobody is in the room
	stateJoining       = "joining"
	stateInRoom        = "in_room" // in the room; onAir says whether ffmpeg is sending
	stateError         = "error"   // the last try failed; it is tried again
)

// service joins the room while the producer wants to be live and somebody
// is in the room, and sends one participant to the RTMP service.
type service struct {
	cfg    config
	client *purpleume.Client

	mu      sync.Mutex
	live    bool // the producer pressed Go live
	stop    context.CancelFunc
	wake    chan struct{}
	state   string
	err     string
	current *stream
}

func newService(cfg config) *service {
	return &service{cfg: cfg, state: stateOff, wake: make(chan struct{}, 1)}
}

func (s *service) set(state string, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	msg := ""
	if err != nil {
		msg = err.Error()
	}
	if s.state != state || s.err != msg {
		if msg != "" {
			log.Printf("%s: %s", state, msg)
		} else {
			log.Print(state)
		}
	}
	s.state, s.err = state, msg
}

// setLive is Go live (true) and Stop (false) of the producer page.
func (s *service) setLive(on bool) {
	s.mu.Lock()
	s.live = on
	stop := s.stop
	s.mu.Unlock()
	if !on && stop != nil {
		stop() // leaves the room
	}
	select {
	case s.wake <- struct{}{}:
	default:
	}
}

func (s *service) wantsLive() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.live
}

// run looks, while the producer wants to be live, every poll interval
// whether somebody is in the room, through the REST API, and joins when
// somebody is. The worker never opens a room by itself: a room it kept open
// would count its minutes.
func (s *service) run(ctx context.Context) {
	if err := s.cfg.check(); err != nil {
		// Keep serving /healthz and the page, which say what is missing.
		s.set(stateNotConfigured, err)
		<-ctx.Done()
		return
	}
	client, err := purpleume.NewClient(s.cfg.secret)
	if err != nil {
		s.set(stateNotConfigured, err)
		<-ctx.Done()
		return
	}
	s.client = client
	minter := purpleume.NewTokenMinter(s.cfg.secret)
	wait := time.Duration(0)
	for {
		select {
		case <-ctx.Done():
			return
		case <-s.wake:
		case <-time.After(wait):
		}
		wait = s.cfg.poll
		if !s.wantsLive() {
			s.set(stateOff, nil)
			continue
		}
		others, err := othersInRoom(ctx, client, s.cfg.room, s.cfg.identity)
		if err != nil {
			if ctx.Err() != nil {
				return
			}
			s.set(stateError, err)
			wait = retryAfter(err, s.cfg.poll)
			continue
		}
		if others == 0 {
			s.set(stateWaiting, nil)
			continue
		}
		session, cancel := context.WithCancel(ctx)
		s.mu.Lock()
		s.stop = cancel
		s.mu.Unlock()
		err = s.session(session, minter)
		cancel()
		if err != nil && ctx.Err() == nil {
			s.set(stateError, err)
			wait = retryAfter(err, s.cfg.poll)
		}
	}
}

// othersInRoom counts the participants of the room other than the worker.
// A room that is not open is not found.
func othersInRoom(ctx context.Context, client *purpleume.Client, room, self string) (int, error) {
	n := 0
	for p, err := range client.Participants.ListAll(ctx, room, nil) {
		var apiErr *purpleume.APIError
		if errors.As(err, &apiErr) && apiErr.Code == purpleume.CodeNotFound {
			return 0, nil
		}
		if err != nil {
			return 0, err
		}
		if p.Identity != self {
			n++
		}
	}
	return n, nil
}

// retryAfter is how long to wait after an error: what the server asked for,
// a minute for errors that do not go away by themselves, else the usual.
func retryAfter(err error, usual time.Duration) time.Duration {
	var apiErr *purpleume.APIError
	if errors.As(err, &apiErr) {
		switch {
		case apiErr.RetryAfter > 0:
			return apiErr.RetryAfter
		case apiErr.Code == purpleume.CodeUnauthorized, apiErr.Code == purpleume.CodeForbidden,
			apiErr.Code == purpleume.CodeAccountSuspended:
			return time.Minute
		}
	}
	var rtcErr *rtc.Error
	if errors.As(err, &rtcErr) {
		switch {
		case rtcErr.RetryAfter > 0:
			return rtcErr.RetryAfter
		case rtcErr.Code == rtc.CodeUnauthorized, rtcErr.Code == rtc.CodeInvalidToken, rtcErr.Code == rtc.CodeForbidden,
			rtcErr.Code == rtc.CodeAccountSuspended, rtcErr.Code == rtc.CodeLimitExceeded:
			return time.Minute
		}
	}
	return max(usual, 10*time.Second)
}

// session joins the room, sends, and leaves on Stop or once everybody else
// has gone.
func (s *service) session(ctx context.Context, minter *purpleume.TokenMinter) error {
	s.set(stateJoining, nil)
	mint := func(context.Context) (string, error) { return mintToken(minter, s.cfg) }
	token, err := mint(ctx)
	if err != nil {
		return err
	}
	h := newStream(s.cfg.stream, s.announce)
	var readers sync.WaitGroup
	room, err := rtc.Connect(ctx, token, &rtc.Options{
		GetToken: mint,
		OnEvent: func(r *rtc.Room, ev rtc.Event) {
			switch ev := ev.(type) {
			case rtc.TrackSubscribed:
				if !h.wants(ev.Participant.Identity(), ev.Track.Kind(), ev.Publication.Source()) {
					r.Unsubscribe(ev.Publication)
					return
				}
				if ev.Track.Kind() == rtc.KindVideo {
					// Ask for the largest layer of a simulcast camera; the
					// server sends a smaller one when the network needs it.
					_ = ev.Publication.SetQuality(rtc.QualityHigh)
				}
				readers.Add(1)
				go func() {
					defer readers.Done()
					h.read(ev)
				}()
			case rtc.ModerationChanged, rtc.TrackModerationChanged, rtc.ModerationStatusChanged:
				h.checkConcealed()
			case rtc.ParticipantJoined:
				log.Printf("%s joined", ev.Participant.Identity())
			case rtc.ParticipantLeft:
				log.Printf("%s left (%s)", ev.Participant.Identity(), ev.Reason)
			case rtc.SubscriptionFailed:
				log.Printf("%s: not received: %v", ev.Participant.Identity(), ev.Err)
			case rtc.Reconnecting:
				log.Printf("reconnecting (attempt %d)", ev.Attempt)
			case rtc.Disconnected:
				log.Printf("left the room: %s", ev.Reason)
			}
		},
	})
	if err != nil {
		return err
	}
	s.mu.Lock()
	s.current = h
	s.mu.Unlock()
	s.set(stateInRoom, nil)
	log.Printf("in room %s as %s", room.Name(), s.cfg.identity)

	done := make(chan struct{})
	watched := make(chan struct{})
	go func() {
		defer close(watched)
		h.watchdog(done)
	}()

	// While the worker stays, the room stays open and its minutes count.
	// Leave on Stop, or once everybody else has gone.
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
			} else if time.Since(emptySince) >= s.cfg.idle {
				log.Printf("nobody else has been in the room for %s", s.cfg.idle)
				break wait
			}
		}
	}
	_ = room.Close() // ends every track, so each reader returns
	readers.Wait()
	close(done)
	<-watched
	h.end()

	s.mu.Lock()
	s.current = nil
	s.mu.Unlock()
	s.set(stateWaiting, nil)
	if err := room.Err(); err != nil && ctx.Err() == nil {
		return err
	}
	return nil
}

// announce tells every page in the room that the broadcast went on or off
// the air, with a message from the server on the topic "broadcast". A page
// that connects with messages: true shows an On air badge from it.
func (s *service) announce(on bool) {
	if s.client == nil {
		return
	}
	payload, _ := json.Marshal(map[string]bool{"onAir": on})
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	err := s.client.Rooms.SendMessage(ctx, s.cfg.room, purpleume.SendMessageRequest{Payload: string(payload), Topic: "broadcast"}, nil)
	if err != nil {
		log.Printf("could not send the broadcast message: %v", err)
	}
}

// status is the body of GET /api/broadcast.
type status struct {
	Room    string    `json:"room"`
	Live    bool      `json:"live"` // the producer pressed Go live
	State   string    `json:"state"`
	Error   string    `json:"error,omitempty"`
	OnAir   bool      `json:"onAir"`
	Showing string    `json:"showing,omitempty"` // identity on air
	Since   time.Time `json:"since,omitzero"`
}

func (s *service) status() status {
	s.mu.Lock()
	st := status{Room: s.cfg.room, Live: s.live, State: s.state, Error: s.err}
	h := s.current
	s.mu.Unlock()
	if h != nil {
		st.Showing, st.Since = h.status()
		st.OnAir = !st.Since.IsZero()
	}
	return st
}
