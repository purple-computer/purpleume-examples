// Rooms from Go with the REST API: plan room names in your own schedule,
// list the rooms that are live, and close a room when its session is over.
//
// A purpleUMe room is never created through the API: it starts when the first
// person joins with a token for its name and ends when the last one leaves.
// So "creating" a room here means adding its name to the schedule; the token
// route mints tokens only for scheduled names inside their time window, and
// the sweeper closes live rooms whose session has ended.
package main

import (
	"bufio"
	"context"
	"log"
	"net/http"
	"os"
	"strings"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
)

func main() {
	loadDotEnv(".env")
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}

	s, err := newServer(os.Getenv("PURPLEUME_API_SECRET"), os.Getenv("ADMIN_PASSCODE"), os.Getenv("ROOM_PASSCODE"))
	var handler http.Handler
	if err != nil {
		// Still serve /healthz and say what is missing on every other route,
		// so a deploy without the variables says what to fix.
		log.Print(err)
		handler = misconfigured(err)
	} else {
		handler = s.routes()
		go s.sweep(context.Background(), 30*time.Second)
	}
	srv := &http.Server{
		Addr:              ":" + port,
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
	}
	log.Printf("Admin page on http://localhost:%s, join page on http://localhost:%s/join", port, port)
	log.Fatal(srv.ListenAndServe())
}

type configError struct{ message string }

func (e *configError) Error() string { return e.message }

func newServer(apiSecret, adminPasscode, roomPasscode string, opts ...purpleume.Option) (*server, error) {
	if apiSecret == "" {
		return nil, &configError{"Set PURPLEUME_API_SECRET (see .env.example)."}
	}
	if len(adminPasscode) < 12 || len(roomPasscode) < 12 {
		return nil, &configError{"Set ADMIN_PASSCODE and ROOM_PASSCODE to at least 12 characters (see .env.example)."}
	}
	// One client for the whole process. It retries what is safe to retry.
	opts = append([]purpleume.Option{purpleume.WithUserAgent("purpleume-examples-recipe-rooms-rest-go")}, opts...)
	client, err := purpleume.NewClient(apiSecret, opts...)
	if err != nil {
		return nil, &configError{"PURPLEUME_API_SECRET is not an API key secret (pum_sk_...)."}
	}
	return &server{
		client:        client,
		minter:        purpleume.NewTokenMinter(apiSecret),
		adminPasscode: adminPasscode,
		roomPasscode:  roomPasscode,
		schedule:      newSchedule(),
		limiter:       newFailureLimiter(),
		now:           time.Now,
	}, nil
}

func misconfigured(err error) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	})
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
	})
	return mux
}

// loadDotEnv reads KEY=value lines from a local .env file, for development.
// Variables already set in the environment win.
func loadDotEnv(name string) {
	f, err := os.Open(name)
	if err != nil {
		return
	}
	defer f.Close()
	s := bufio.NewScanner(f)
	for s.Scan() {
		line := strings.TrimSpace(s.Text())
		key, value, ok := strings.Cut(line, "=")
		if !ok || strings.HasPrefix(line, "#") {
			continue
		}
		key = strings.TrimSpace(key)
		if _, set := os.LookupEnv(key); !set {
			os.Setenv(key, strings.Trim(strings.TrimSpace(value), `"'`))
		}
	}
}
