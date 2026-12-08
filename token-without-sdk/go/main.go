// The smallest token server: POST /token and GET /healthz, on net/http.
package main

import (
	"encoding/json"
	"io"
	"log"
	"net/http"
	"os"
)

func send(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(body)
}

func main() {
	secret := os.Getenv("PURPLEUME_API_SECRET")
	passcode := os.Getenv("ROOM_PASSCODE")
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		send(w, http.StatusOK, map[string]bool{"ok": true})
	})
	mux.HandleFunc("POST /token", func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(io.LimitReader(r.Body, 4096))
		if err != nil {
			send(w, http.StatusBadRequest, map[string]string{"error": "Could not read the body"})
			return
		}
		status, out := issue(body, secret, passcode)
		send(w, status, out)
	})

	log.Printf("Listening on http://localhost:%s", port)
	log.Fatal(http.ListenAndServe(":"+port, mux))
}
