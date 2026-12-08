// An operator console for purpleUMe rooms, with the Go server SDK: list the
// live rooms, look into one, remove or ban a participant, mute a microphone,
// send an announcement, close a room, and mint a token to look in yourself.
// The page (index.html) calls the JSON routes in server.go with the
// operator passcode.
package main

import (
	"bufio"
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

	handler, err := newHandler(os.Getenv("PURPLEUME_API_SECRET"), os.Getenv("ADMIN_PASSCODE"))
	if err != nil {
		// Still serve /healthz and say what is missing on every other route,
		// so a deploy without the variables says what to fix.
		log.Print(err)
		handler = misconfigured(err)
	}
	srv := &http.Server{
		Addr:              ":" + port,
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
	}
	log.Printf("Operator console on http://localhost:%s", port)
	log.Fatal(srv.ListenAndServe())
}

type configError struct{ message string }

func (e *configError) Error() string { return e.message }

func newHandler(apiSecret, passcode string) (http.Handler, error) {
	if apiSecret == "" {
		return nil, &configError{"Set PURPLEUME_API_SECRET (see .env.example)."}
	}
	if len(passcode) < 12 {
		return nil, &configError{"Set ADMIN_PASSCODE to at least 12 characters (see .env.example)."}
	}
	// One client for every REST call. It retries what is safe to retry.
	client, err := purpleume.NewClient(apiSecret, purpleume.WithUserAgent("purpleume-examples-rest-go"))
	if err != nil {
		return nil, &configError{"PURPLEUME_API_SECRET is not an API key secret (pum_sk_...)."}
	}
	s := &server{client: client, minter: purpleume.NewTokenMinter(apiSecret), passcode: passcode, limiter: newFailureLimiter()}
	return s.routes(), nil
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
