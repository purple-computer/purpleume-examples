package main

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"strconv"
	"sync"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
	"github.com/purple-computer/purpleume-go-sdk/rtc"
)

const agentIdentity = "agent"

var opusDuration = rtc.OpusDuration

// turns cuts the caller's Opus packets into utterances without decoding them:
// an Opus packet of speech is larger than one of silence or quiet noise.
// feed returns turnStart when somebody begins to speak, and the packets of
// the utterance when they have stopped.
type turns struct {
	speechBytes int // a packet at least this large counts as speech
	talking     bool
	loud        int           // speech packets in a row, before an utterance starts
	quiet       time.Duration // in a row, while talking
	spoken      time.Duration // speech in this utterance
	packets     [][]byte
	length      time.Duration
}

const (
	turnStartPackets = 3                      // speech packets in a row that begin an utterance
	turnEnd          = 700 * time.Millisecond // quiet that ends it
	turnBefore       = 300 * time.Millisecond // kept from before it began
	turnShortest     = 300 * time.Millisecond // of speech; anything shorter is dropped
	turnLongest      = 15 * time.Second       // a longer utterance is cut here
)

type turnEvent int

const (
	turnNone turnEvent = iota
	turnStart
	turnDone
)

func (t *turns) feed(packet []byte) (turnEvent, [][]byte) {
	d := opusDuration(packet)
	loud := len(packet) >= t.speechBytes
	t.packets = append(t.packets, packet)
	t.length += d
	if !t.talking {
		if loud {
			t.loud++
		} else {
			t.loud = 0
		}
		for t.length > turnBefore+d && len(t.packets) > 1 { // keep only a little from before
			t.length -= opusDuration(t.packets[0])
			t.packets = t.packets[1:]
		}
		if t.loud >= turnStartPackets {
			t.talking, t.quiet, t.spoken = true, 0, time.Duration(t.loud)*d
			return turnStart, nil
		}
		return turnNone, nil
	}
	if loud {
		t.quiet, t.spoken = 0, t.spoken+d
	} else {
		t.quiet += d
	}
	if t.quiet < turnEnd && t.length < turnLongest {
		return turnNone, nil
	}
	packets, spoken := t.packets, t.spoken
	t.talking, t.loud, t.packets, t.length = false, 0, nil, 0
	if spoken < turnShortest {
		return turnDone, nil // a click or a cough: nothing to answer
	}
	return turnDone, packets
}

// voice is where the agent's speech goes: an rtc.Pacer in the room.
type voice interface {
	Push(ctx context.Context, data []byte, d time.Duration) error
	Clear()
	Drain(ctx context.Context) error
}

// messenger sends room messages: the rtc.Room.
type messenger interface {
	SendMessage(ctx context.Context, payload string, opts *rtc.MessageOptions) (rtc.SentMessage, error)
}

// agent answers one caller. A reply runs in its own goroutine with its own
// context, which the next utterance cancels (barge-in).
type agent struct {
	mode  string // echo or llm
	ai    *aiClient
	voice voice
	room  messenger

	mu      sync.Mutex
	cancel  context.CancelFunc
	replies sync.WaitGroup
	history []chatMessage
	segment int
}

// listen reads the caller's packets until the track ends.
func (a *agent) listen(ctx context.Context, who string, next func(context.Context) (*rtc.Sample, error), speechBytes int) {
	t := &turns{speechBytes: speechBytes}
	a.state(ctx, "listening")
	for {
		s, err := next(ctx)
		if err != nil {
			return // io.EOF: unpublished, left, or the room ended
		}
		switch ev, packets := t.feed(s.Data); {
		case ev == turnStart:
			a.interrupt(ctx)
		case ev == turnDone && packets != nil:
			log.Printf("heard %d packets from %s", len(packets), who)
			a.startReply(ctx, who, packets)
		}
	}
}

// interrupt stops what the agent is saying: first what produces the
// speech, then what still waits to be sent.
func (a *agent) interrupt(ctx context.Context) {
	a.mu.Lock()
	cancel := a.cancel
	a.cancel = nil
	a.mu.Unlock()
	if cancel != nil {
		cancel()
		a.voice.Clear()
		a.state(ctx, "listening")
	}
}

func (a *agent) startReply(ctx context.Context, who string, packets [][]byte) {
	a.interrupt(ctx)
	rctx, cancel := context.WithCancel(ctx)
	a.mu.Lock()
	a.cancel = cancel
	a.mu.Unlock()
	a.replies.Add(1)
	go func() {
		defer a.replies.Done()
		defer cancel()
		if err := a.reply(rctx, who, packets); err != nil && !errors.Is(err, context.Canceled) {
			log.Printf("no answer: %v", err)
		}
		if rctx.Err() == nil {
			a.state(ctx, "listening")
		}
	}()
}

func (a *agent) reply(ctx context.Context, who string, heard [][]byte) error {
	var speech [][]byte
	if a.mode == "echo" {
		// Says back what it heard, half a second later: the packets as they came.
		select {
		case <-time.After(500 * time.Millisecond):
		case <-ctx.Done():
			return ctx.Err()
		}
		speech = heard
	} else {
		a.state(ctx, "thinking")
		text, err := a.ai.transcribe(ctx, oggFile(heard, 1))
		if err != nil || text == "" {
			return err
		}
		a.transcript(ctx, text, who)
		a.mu.Lock()
		history := append(append([]chatMessage(nil), a.history...), chatMessage{Role: "user", Content: text})
		a.mu.Unlock()
		if len(history) > 20 {
			history = history[len(history)-20:]
		}
		answer, err := a.ai.chat(ctx, history)
		if err != nil || answer == "" {
			return err
		}
		if speech, err = a.ai.speak(ctx, answer); err != nil {
			return err
		}
		a.mu.Lock()
		a.history = append(history, chatMessage{Role: "assistant", Content: answer})
		a.mu.Unlock()
		a.transcript(ctx, answer, "")
	}
	a.state(ctx, "speaking")
	for _, p := range speech {
		if err := a.voice.Push(ctx, p, opusDuration(p)); err != nil {
			return err // cancelled: the caller talks
		}
	}
	return a.voice.Drain(ctx)
}

// The page shows what the agent is doing and what was said, with the same
// topics and forms as the Python SDK's send_agent_state and send_transcript.

func (a *agent) state(ctx context.Context, state string) {
	a.send(ctx, map[string]any{"state": state}, "agent.state")
}

func (a *agent) transcript(ctx context.Context, text, speaker string) {
	a.mu.Lock()
	a.segment++
	body := map[string]any{"text": text, "segment": strconv.Itoa(a.segment), "final": true}
	a.mu.Unlock()
	if speaker != "" {
		body["speaker"] = speaker
	}
	a.send(ctx, body, "transcript")
}

func (a *agent) send(ctx context.Context, body map[string]any, topic string) {
	payload, _ := json.Marshal(body)
	if len(payload) > 4096 {
		return
	}
	a.mu.Lock()
	room := a.room
	a.mu.Unlock()
	if room == nil {
		return // not connected yet
	}
	_, err := room.SendMessage(ctx, string(payload), &rtc.MessageOptions{Topic: topic})
	var rtcErr *rtc.Error
	if err != nil && !(errors.As(err, &rtcErr) && rtcErr.Code == rtc.CodeNotConnected) && ctx.Err() == nil {
		log.Printf("message not sent: %v", err) // not_connected: messages are not open yet
	}
}

// agentToken lets the agent speak (a microphone track), listen and send
// messages, in a voice-only room.
func agentToken(minter *purpleume.TokenMinter, room string) (string, error) {
	yes := true
	return minter.Mint(purpleume.TokenOptions{
		Room:     room,
		Identity: agentIdentity,
		Name:     "Voice agent (Go)",
		TTL:      10 * time.Minute, // to join; GetToken supplies a new one when it reconnects
		Grants: &purpleume.Grants{ // written out: a token without grants allows everything
			Publish:   &yes,
			Subscribe: &yes,
			Sources:   []purpleume.TrackSource{purpleume.SourceMicrophone},
			Message:   &yes,
		},
		MaxResolution: purpleume.ResolutionAudio,
	})
}

// runAgent joins the room as the agent and answers the caller until the
// caller leaves (or never comes), or the room ends.
func runAgent(ctx context.Context, c config, minter *purpleume.TokenMinter, room, caller string) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	mint := func(context.Context) (string, error) { return agentToken(minter, room) }
	token, err := mint(ctx)
	if err != nil {
		return err
	}
	track, err := rtc.NewLocalTrack(rtc.LocalTrackOptions{Codec: rtc.CodecOpus})
	if err != nil {
		return err
	}
	pacer := rtc.NewPacer(track, 10*time.Second)
	defer pacer.Close()
	var ai *aiClient
	if c.mode == "llm" {
		ai = newAIClient(c.ai)
	}
	a := &agent{mode: c.mode, ai: ai, voice: pacer}
	arrived := make(chan struct{}, 1)

	// purpleume:excerpt start
	r, err := rtc.Connect(ctx, token, &rtc.Options{
		GetToken:  mint,
		Subscribe: rtc.SubscribeAudio,
		Messages:  true,
		OnEvent: func(r *rtc.Room, ev rtc.Event) {
			switch ev := ev.(type) {
			case rtc.TrackSubscribed:
				// The caller's microphone: Opus packets, read on a goroutine of their own.
				if ev.Participant.Identity() == caller && ev.Publication.Source() == rtc.SourceMicrophone {
					select {
					case arrived <- struct{}{}:
					default:
					}
					go a.listen(ctx, caller, ev.Track.ReadSample, c.speechBytes)
				}
			case rtc.ParticipantLeft:
				if ev.Participant.Identity() == caller {
					log.Printf("%s left %s (%s)", caller, room, ev.Reason)
					cancel() // the call is over: the agent leaves too
				}
			}
		},
	})
	if err != nil {
		return err
	}
	defer r.Close()
	a.mu.Lock()
	a.room = r
	a.mu.Unlock()
	if _, err := r.Publish(ctx, track); err != nil { // the agent's voice
		return err
	}
	// purpleume:excerpt end
	log.Printf("joined %s as %s (%s)", room, agentIdentity, c.mode)

	select {
	case <-arrived:
	case <-time.After(60 * time.Second):
		log.Printf("nobody came to %s", room)
		return nil
	case <-ctx.Done():
	case <-r.Done():
	}
	select {
	case <-ctx.Done():
	case <-r.Done():
	}
	cancel()
	a.replies.Wait()
	return r.Err()
}
