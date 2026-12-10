package main

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
)

var (
	roomRE     = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{2,63}$`)
	identityRE = regexp.MustCompile(`^user-[0-9a-f]{16}$`)
)

const nameMax = 40

// sameString compares in constant time, whatever the lengths.
func sameString(a, b string) bool {
	ha, hb := sha256.Sum256([]byte(a)), sha256.Sum256([]byte(b))
	return subtle.ConstantTimeCompare(ha[:], hb[:]) == 1
}

// passcodeOK checks `Authorization: Bearer <CALL_PASSCODE>`. The passcode
// stands in for your sign-in: check the session here in your application.
func (s *service) passcodeOK(r *http.Request) bool {
	given, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	return ok && given != "" && sameString(given, s.passcode)
}

// A seat is the identity and an HMAC of it with the room: the app sends it
// back when the SDK needs a fresh token, and comes back as the same person.
func (s *service) seatFor(room, identity string) string {
	m := hmac.New(sha256.New, []byte(s.secret))
	m.Write([]byte("seat\n" + room + "\n" + identity))
	return identity + "." + base64.RawURLEncoding.EncodeToString(m.Sum(nil))
}

func (s *service) identityOf(room, seat string) (string, bool) {
	dot := strings.LastIndexByte(seat, '.')
	if dot < 0 || !identityRE.MatchString(seat[:dot]) {
		return "", false
	}
	identity := seat[:dot]
	return identity, sameString(seat, s.seatFor(room, identity))
}

type tokenRequest struct {
	Room string  `json:"room"`
	Name string  `json:"name"`
	Seat *string `json:"seat"`
}

// handleToken is POST /api/token: Authorization: Bearer <CALL_PASSCODE> and
// {"room", "name", "seat"?}. Answers {"token", "seat"}, and makes sure the
// meter is in that room.
func (s *service) handleToken(w http.ResponseWriter, r *http.Request) {
	if !s.passcodeOK(r) {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "wrong passcode"})
		return
	}
	var req tokenRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "send JSON"})
		return
	}
	room := strings.ToLower(strings.TrimSpace(req.Room))
	name := strings.TrimSpace(req.Name)
	if !roomRE.MatchString(room) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "room: 3 to 64 lowercase letters, digits or dashes"})
		return
	}
	if name == "" || utf8.RuneCountInString(name) > nameMax || strings.ContainsFunc(name, func(r rune) bool { return r < 0x20 || r == 0x7f }) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "name: 1 to 40 characters"})
		return
	}
	identity := "user-" + randomHex(8)
	if req.Seat != nil {
		id, ok := s.identityOf(room, *req.Seat)
		if !ok {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "that seat is not for this room"})
			return
		}
		identity = id
	}
	yes, no := true, false
	token, err := s.minter.Mint(purpleume.TokenOptions{
		Room:     room,
		Identity: identity,
		Name:     name,
		TTL:      10 * time.Minute, // to join; people already in the call stay connected
		// Written out: a token without grants allows everything.
		Grants: &purpleume.Grants{
			Publish:   &yes,
			Subscribe: &yes,
			Sources:   []purpleume.TrackSource{purpleume.TrackSource("camera"), purpleume.TrackSource("microphone")},
			Message:   &no,
		},
	})
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not sign a token"})
		return
	}
	if s.meters != nil { // nil in the tests
		s.meters.ensure(room)
	}
	writeJSON(w, http.StatusOK, map[string]string{"token": token, "seat": s.seatFor(room, identity)})
}

func randomHex(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}
