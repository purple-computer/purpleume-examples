package main

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"time"
)

type tokenRequest struct {
	Room     *string `json:"room"`
	Passcode *string `json:"passcode"`
}

// issue is what POST /token answers, without the HTTP part, so the tests can call it.
func issue(body []byte, secret, passcode string) (int, map[string]string) {
	if len(passcode) < 12 {
		return http.StatusInternalServerError, map[string]string{"error": "Set ROOM_PASSCODE to at least 12 characters"}
	}
	if _, err := keyIDFromSecret(secret); err != nil {
		return http.StatusInternalServerError, map[string]string{"error": "Set PURPLEUME_API_SECRET to an API key secret (pum_sk_...)"}
	}
	var req tokenRequest
	if json.Unmarshal(body, &req) != nil || req.Room == nil || req.Passcode == nil {
		return http.StatusBadRequest, map[string]string{"error": "Send JSON with room and passcode"}
	}
	// Who: whoever knows the passcode. Replace this with your own sign-in.
	// Hashing first makes both sides the same length.
	given, want := sha256.Sum256([]byte(*req.Passcode)), sha256.Sum256([]byte(passcode))
	if subtle.ConstantTimeCompare(given[:], want[:]) != 1 {
		return http.StatusUnauthorized, map[string]string{"error": "Wrong passcode"}
	}
	// Which room: any valid name. Decide this from your own data in your application.
	if !roomRe.MatchString(*req.Room) {
		return http.StatusBadRequest, map[string]string{"error": "room must be 1-128 characters of A-Z a-z 0-9 _ . : -"}
	}
	// The server picks the identity, so nobody can join as someone else.
	id := make([]byte, 4)
	rand.Read(id)
	identity := "guest-" + hex.EncodeToString(id)
	token, err := mintToken(secret, *req.Room, identity, 10*time.Minute, time.Now())
	if err != nil {
		return http.StatusInternalServerError, map[string]string{"error": err.Error()}
	}
	return http.StatusOK, map[string]string{"token": token, "identity": identity, "room": *req.Room}
}
