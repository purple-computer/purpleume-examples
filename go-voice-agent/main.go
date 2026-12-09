// Command go-voice-agent is an AI voice agent in one Go binary: the rtc
// package of the Go SDK joins a purpleUMe room, hears the caller and answers.
//
//	go run .            then open http://localhost:8080
//
// POST /api/call checks ROOM_PASSCODE, picks a new room, signs the caller's
// token and starts an agent goroutine there. AGENT_MODE=echo (the default)
// says back what it heard; AGENT_MODE=llm answers with speech to text, a
// language model and text to speech (ai.go). See README.md.
package main

import (
	"bufio"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
)

//go:embed index.html
var indexPage []byte

type config struct {
	secret, passcode, mode, port string
	maxCalls, speechBytes        int
	ai                           aiConfig
}

func readConfig() config {
	c := config{
		secret:      os.Getenv("PURPLEUME_API_SECRET"),
		passcode:    os.Getenv("ROOM_PASSCODE"),
		mode:        envOr("AGENT_MODE", "echo"),
		port:        envOr("PORT", "8080"),
		maxCalls:    4,
		speechBytes: 40,
		ai: aiConfig{
			baseURL: os.Getenv("OPENAI_BASE_URL"), apiKey: os.Getenv("OPENAI_API_KEY"),
			sttModel: os.Getenv("OPENAI_STT_MODEL"), chatModel: os.Getenv("OPENAI_CHAT_MODEL"),
			ttsModel: os.Getenv("OPENAI_TTS_MODEL"), ttsVoice: os.Getenv("OPENAI_TTS_VOICE"),
			language: os.Getenv("AGENT_LANGUAGE"), prompt: os.Getenv("AGENT_PROMPT"),
		},
	}
	if n, err := strconv.Atoi(os.Getenv("MAX_CALLS")); err == nil && n > 0 {
		c.maxCalls = n
	}
	if n, err := strconv.Atoi(os.Getenv("AGENT_SPEECH_BYTES")); err == nil && n > 0 {
		c.speechBytes = n
	}
	return c
}

// check reports what is missing before a call can start.
func (c config) check() error {
	switch {
	case c.secret == "":
		return errors.New("set PURPLEUME_API_SECRET (see .env.example)")
	case len(c.passcode) < 12:
		return errors.New("set ROOM_PASSCODE to 12 or more characters")
	}
	if _, err := purpleume.KeyIDFromSecret(c.secret); err != nil {
		return errors.New("PURPLEUME_API_SECRET is not an API key secret (pum_sk_...)")
	}
	switch c.mode {
	case "echo":
		return nil
	case "llm":
		return c.ai.check()
	}
	return errors.New("AGENT_MODE is echo or llm")
}

// calls are the rooms with an agent in them, at most maxCalls at a time.
type calls struct {
	mu    sync.Mutex
	rooms map[string]string // room -> caller identity
	max   int
	start func(room, caller string) // runs the agent; tests replace it
}

var errBusy = errors.New("every agent is busy, try again in a minute")

func (cs *calls) open(caller string) (string, error) {
	cs.mu.Lock()
	defer cs.mu.Unlock()
	if len(cs.rooms) >= cs.max {
		return "", errBusy
	}
	room := "call-" + randomHex(4)
	cs.rooms[room] = caller
	go func() {
		cs.start(room, caller)
		cs.mu.Lock()
		delete(cs.rooms, room)
		cs.mu.Unlock()
	}()
	return room, nil
}

func (cs *calls) caller(room string) (string, bool) {
	cs.mu.Lock()
	defer cs.mu.Unlock()
	who, ok := cs.rooms[room]
	return who, ok
}

// callerToken lets the caller publish a microphone and subscribe, but not
// send messages: every caption on the page comes from the agent.
func callerToken(minter *purpleume.TokenMinter, room, identity string) (string, error) {
	yes, no := true, false
	return minter.Mint(purpleume.TokenOptions{
		Room:     room,
		Identity: identity,
		TTL:      10 * time.Minute, // to join; people in the call stay connected
		Grants: &purpleume.Grants{
			Publish:   &yes,
			Subscribe: &yes,
			Sources:   []purpleume.TrackSource{purpleume.SourceMicrophone},
			Message:   &no,
		},
		MaxResolution: purpleume.ResolutionAudio, // the same voice-only room as the agent
	})
}

var callRoom = regexp.MustCompile(`^call-[0-9a-f]{8}$`)

func routes(c config, configErr error, minter *purpleume.TokenMinter, cs *calls) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		_, _ = w.Write([]byte("ok\n"))
	})
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache")
		_, _ = w.Write(indexPage)
	})
	// POST /api/call {"passcode"}: a new call. With "room" and "identity": a
	// new token for a call that is going on (the SDK asks when it reconnects).
	mux.HandleFunc("POST /api/call", func(w http.ResponseWriter, r *http.Request) {
		if configErr != nil {
			writeError(w, http.StatusServiceUnavailable, configErr.Error())
			return
		}
		var body struct{ Passcode, Room, Identity string }
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&body); err != nil {
			writeError(w, http.StatusBadRequest, "send a JSON body")
			return
		}
		// The passcode stands in for your sign-in.
		if !passcodeOK(body.Passcode, c.passcode) {
			writeError(w, http.StatusUnauthorized, "wrong passcode")
			return
		}
		if body.Room != "" {
			who, ok := cs.caller(body.Room)
			if !callRoom.MatchString(body.Room) || !ok || who != body.Identity {
				writeError(w, http.StatusNotFound, "this call has ended")
				return
			}
			token, err := callerToken(minter, body.Room, who)
			if err != nil {
				writeError(w, http.StatusInternalServerError, err.Error())
				return
			}
			writeJSON(w, http.StatusOK, map[string]string{"token": token})
			return
		}
		identity := "caller-" + randomHex(3)
		room, err := cs.open(identity)
		if err != nil {
			writeError(w, http.StatusServiceUnavailable, err.Error())
			return
		}
		token, err := callerToken(minter, room, identity)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"token": token, "room": room, "identity": identity, "agent": agentIdentity, "mode": c.mode})
	})
	return mux
}

func main() {
	log.SetFlags(log.Ltime)
	loadDotEnv(".env")
	c := readConfig()
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	configErr := c.check()
	var minter *purpleume.TokenMinter
	if configErr != nil {
		// Keep answering /healthz so the platform shows the service, and say
		// what is missing in the log and to the page.
		log.Print(configErr)
	} else {
		minter = purpleume.NewTokenMinter(c.secret)
	}
	var agents sync.WaitGroup
	cs := &calls{rooms: map[string]string{}, max: c.maxCalls, start: func(room, caller string) {
		agents.Add(1)
		defer agents.Done()
		if err := runAgent(ctx, c, minter, room, caller); err != nil {
			log.Printf("agent in %s: %v", room, err)
		}
	}}
	srv := &http.Server{Addr: net.JoinHostPort("", c.port), Handler: routes(c, configErr, minter, cs), ReadHeaderTimeout: 10 * time.Second}
	go func() {
		log.Printf("listening on http://localhost:%s", c.port)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatal(err)
		}
	}()
	<-ctx.Done()
	shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = srv.Shutdown(shutdown)
	agents.Wait() // every agent leaves its room
}

// passcodeOK compares in constant time. Hashing first makes both sides the
// same length.
func passcodeOK(given, passcode string) bool {
	if passcode == "" {
		return false
	}
	a, b := sha256.Sum256([]byte(given)), sha256.Sum256([]byte(passcode))
	return subtle.ConstantTimeCompare(a[:], b[:]) == 1
}

func randomHex(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func envOr(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

// loadDotEnv sets the variables of a .env file that are not set already.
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
