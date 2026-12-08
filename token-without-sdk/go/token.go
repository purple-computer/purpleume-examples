// Signs a purpleUMe connection token with the standard library only.
// The same steps, in the same order, are in every folder of this example.
package main

import (
	"crypto/ed25519"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"
)

var (
	// pum_sk_<ULID of the key id>_<43 characters>. The key id is "key_" + that ULID.
	secretRe   = regexp.MustCompile(`^pum_sk_([0-7][0-9A-HJKMNP-TV-Z]{25})_[A-Za-z0-9_-]{43}$`)
	roomRe     = regexp.MustCompile(`^[A-Za-z0-9_.:-]{1,128}$`)
	identityRe = regexp.MustCompile(`^[A-Za-z0-9_.:@-]{1,128}$`)
)

// Grants: a nil pointer or slice leaves the member out (allowed).
type Grants struct {
	Publish   *bool
	Subscribe *bool
	Sources   []string // nil: every source; empty, non-nil: none
	Message   *bool
}

// Claims are the members of the payload. Empty strings and nil pointers are left out.
type Claims struct {
	Iss, Aud, Sub, Jti string
	Iat, Nbf, Exp      int64
	Room, Region       string
	Name, Metadata     string
	Grants             *Grants
	Moderation         *bool
	MaxResolution      string
	ModerationMode     string
}

// Step 1: the API key id, which goes in the header (kid) and in iss.
func keyIDFromSecret(secret string) (string, error) {
	m := secretRe.FindStringSubmatch(secret)
	if m == nil {
		return "", errors.New("PURPLEUME_API_SECRET is not an API key secret (pum_sk_...)")
	}
	return "key_" + m[1], nil
}

func hmacSHA256(key []byte, msg string) []byte {
	m := hmac.New(sha256.New, key)
	m.Write([]byte(msg))
	return m.Sum(nil)
}

func keyMaterial(secret string) []byte { return hmacSHA256([]byte(secret), "rtc-token-v1") }

// Step 2: HMAC-SHA256(secret, "rtc-token-v1"), then HMAC-SHA256(that, "rtc-token-ed25519-v1") is the seed.
func signingSeed(secret string) []byte {
	return hmacSHA256(keyMaterial(secret), "rtc-token-ed25519-v1")
}

// Step 3: JSON written by hand, so that the bytes are the same in every language.
// Short escapes for " \ \b \t \n \f \r; other control characters and U+2028,
// U+2029 as a backslash, u and 4 lowercase hex digits; everything else as it
// is (UTF-8).
func jsonString(s string) string {
	var b strings.Builder
	b.WriteByte('"')
	for _, r := range s {
		switch {
		case r == '"':
			b.WriteString(`\"`)
		case r == '\\':
			b.WriteString(`\\`)
		case r == '\b':
			b.WriteString(`\b`)
		case r == '\t':
			b.WriteString(`\t`)
		case r == '\n':
			b.WriteString(`\n`)
		case r == '\f':
			b.WriteString(`\f`)
		case r == '\r':
			b.WriteString(`\r`)
		case r < 0x20 || r == 0x2028 || r == 0x2029:
			fmt.Fprintf(&b, `\u%04x`, r)
		default:
			b.WriteRune(r)
		}
	}
	b.WriteByte('"')
	return b.String()
}

// payloadJSON writes the members in this order, optional ones only when set:
// iss aud sub jti iat nbf exp room region name metadata
// grants{publish subscribe sources message} moderation maxResolution moderationMode
func payloadJSON(c Claims) string {
	parts := []string{
		`"iss":` + jsonString(c.Iss),
		`"aud":` + jsonString(c.Aud),
		`"sub":` + jsonString(c.Sub),
		`"jti":` + jsonString(c.Jti),
		`"iat":` + strconv.FormatInt(c.Iat, 10),
		`"nbf":` + strconv.FormatInt(c.Nbf, 10),
		`"exp":` + strconv.FormatInt(c.Exp, 10),
		`"room":` + jsonString(c.Room),
		`"region":` + jsonString(c.Region),
	}
	if c.Name != "" {
		parts = append(parts, `"name":`+jsonString(c.Name))
	}
	if c.Metadata != "" {
		parts = append(parts, `"metadata":`+jsonString(c.Metadata))
	}
	if g := c.Grants; g != nil {
		var gp []string
		if g.Publish != nil {
			gp = append(gp, `"publish":`+strconv.FormatBool(*g.Publish))
		}
		if g.Subscribe != nil {
			gp = append(gp, `"subscribe":`+strconv.FormatBool(*g.Subscribe))
		}
		if g.Sources != nil {
			// An empty list is kept: it means nothing may be published.
			s := make([]string, len(g.Sources))
			for i, v := range g.Sources {
				s[i] = jsonString(v)
			}
			gp = append(gp, `"sources":[`+strings.Join(s, ",")+`]`)
		}
		if g.Message != nil {
			gp = append(gp, `"message":`+strconv.FormatBool(*g.Message))
		}
		parts = append(parts, `"grants":{`+strings.Join(gp, ",")+`}`)
	}
	if c.Moderation != nil {
		parts = append(parts, `"moderation":`+strconv.FormatBool(*c.Moderation))
	}
	if c.MaxResolution != "" {
		parts = append(parts, `"maxResolution":`+jsonString(c.MaxResolution))
	}
	if c.ModerationMode != "" {
		parts = append(parts, `"moderationMode":`+jsonString(c.ModerationMode))
	}
	return "{" + strings.Join(parts, ",") + "}"
}

func headerJSON(keyID string) string {
	return `{"alg":"EdDSA","typ":"JWT","kid":` + jsonString(keyID) + `}`
}

var b64 = base64.RawURLEncoding

// signClaims is step 4: base64url(header).base64url(payload), signed with Ed25519.
func signClaims(secret string, c Claims) (string, error) {
	keyID, err := keyIDFromSecret(secret)
	if err != nil {
		return "", err
	}
	c.Iss, c.Aud = keyID, "rtc"
	input := b64.EncodeToString([]byte(headerJSON(keyID))) + "." + b64.EncodeToString([]byte(payloadJSON(c)))
	sig := ed25519.Sign(ed25519.NewKeyFromSeed(signingSeed(secret)), []byte(input))
	return input + "." + b64.EncodeToString(sig), nil
}

// mintToken returns a token for one participant in one room, valid for ttl
// (60 seconds to 24 hours). Region "global" lets purpleUMe place the room.
func mintToken(secret, room, identity string, ttl time.Duration, now time.Time) (string, error) {
	if !roomRe.MatchString(room) {
		return "", errors.New("room must be 1-128 characters of A-Z a-z 0-9 _ . : -")
	}
	if !identityRe.MatchString(identity) {
		return "", errors.New("identity must be 1-128 characters of A-Z a-z 0-9 _ . : @ -")
	}
	if ttl < time.Minute || ttl > 24*time.Hour || ttl%time.Second != 0 {
		return "", errors.New("ttl must be 60 to 86400 seconds")
	}
	jti := make([]byte, 16)
	if _, err := rand.Read(jti); err != nil {
		return "", err
	}
	iat := now.Unix()
	return signClaims(secret, Claims{
		Sub: identity, Jti: hex.EncodeToString(jti),
		Iat: iat, Nbf: iat, Exp: iat + int64(ttl/time.Second),
		Room: room, Region: "global",
	})
}
