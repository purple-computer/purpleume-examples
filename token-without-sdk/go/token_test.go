package main

import (
	"crypto/ed25519"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"os"
	"regexp"
	"strings"
	"testing"
	"time"
)

type vector struct {
	Name           string          `json:"name"`
	Secret         string          `json:"secret"`
	KeyMaterialHex string          `json:"keyMaterialHex"`
	SeedHex        string          `json:"ed25519SeedHex"`
	PublicKey      string          `json:"publicKey"`
	Claims         json.RawMessage `json:"claims"`
	HeaderJSON     string          `json:"headerJson"`
	PayloadJSON    string          `json:"payloadJson"`
	Token          string          `json:"token"`
}

// wireClaims reads the claims of a vector; pointers tell "absent" from "false".
type wireClaims struct {
	Iss, Aud, Sub, Jti string
	Iat, Nbf, Exp      int64
	Room, Region       string
	Name, Metadata     string
	Grants             *struct {
		Publish   *bool     `json:"publish"`
		Subscribe *bool     `json:"subscribe"`
		Sources   *[]string `json:"sources"`
		Message   *bool     `json:"message"`
	}
	Moderation     *bool
	MaxResolution  string
	ModerationMode string
}

func (w wireClaims) claims() Claims {
	c := Claims{Iss: w.Iss, Aud: w.Aud, Sub: w.Sub, Jti: w.Jti, Iat: w.Iat, Nbf: w.Nbf, Exp: w.Exp,
		Room: w.Room, Region: w.Region, Name: w.Name, Metadata: w.Metadata, Moderation: w.Moderation,
		MaxResolution: w.MaxResolution, ModerationMode: w.ModerationMode}
	if g := w.Grants; g != nil {
		c.Grants = &Grants{Publish: g.Publish, Subscribe: g.Subscribe, Message: g.Message}
		if g.Sources != nil {
			c.Grants.Sources = append([]string{}, *g.Sources...)
		}
	}
	return c
}

func loadVectors(t *testing.T) []vector {
	var all []vector
	for _, f := range []string{"token_vectors.json", "extra_token_vectors.json"} {
		raw, err := os.ReadFile("../testdata/" + f)
		if err != nil {
			t.Fatal(err)
		}
		var file struct{ Vectors []vector }
		if err := json.Unmarshal(raw, &file); err != nil {
			t.Fatal(err)
		}
		all = append(all, file.Vectors...)
	}
	return all
}

func TestVectors(t *testing.T) {
	for _, v := range loadVectors(t) {
		t.Run(v.Name, func(t *testing.T) {
			var w wireClaims
			if err := json.Unmarshal(v.Claims, &w); err != nil {
				t.Fatal(err)
			}
			c := w.claims()
			if id, _ := keyIDFromSecret(v.Secret); id != c.Iss {
				t.Errorf("key id %q, want %q", id, c.Iss)
			}
			if v.KeyMaterialHex != "" {
				if got := hex.EncodeToString(keyMaterial(v.Secret)); got != v.KeyMaterialHex {
					t.Errorf("key material %s", got)
				}
				if got := hex.EncodeToString(signingSeed(v.Secret)); got != v.SeedHex {
					t.Errorf("seed %s", got)
				}
				pub := ed25519.NewKeyFromSeed(signingSeed(v.Secret)).Public().(ed25519.PublicKey)
				if got := base64.RawURLEncoding.EncodeToString(pub); got != v.PublicKey {
					t.Errorf("public key %s", got)
				}
				if got := headerJSON(c.Iss); got != v.HeaderJSON {
					t.Errorf("header %s", got)
				}
			}
			if got := payloadJSON(c); got != v.PayloadJSON {
				t.Errorf("payload\n got %s\nwant %s", got, v.PayloadJSON)
			}
			got, err := signClaims(v.Secret, c)
			if err != nil || got != v.Token {
				t.Errorf("token %s, %v", got, err)
			}
		})
	}
}

func claimsOf(t *testing.T, token string) map[string]any {
	raw, err := base64.RawURLEncoding.DecodeString(strings.Split(token, ".")[1])
	if err != nil {
		t.Fatal(err)
	}
	var m map[string]any
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatal(err)
	}
	return m
}

func TestMint(t *testing.T) {
	secret := loadVectors(t)[0].Secret
	token, err := mintToken(secret, "standup", "user-42", 10*time.Minute, time.Unix(1794700800, 0))
	if err != nil {
		t.Fatal(err)
	}
	c := claimsOf(t, token)
	if c["iat"] != 1794700800.0 || c["exp"] != 1794701400.0 || c["region"] != "global" {
		t.Errorf("claims %v", c)
	}
	for _, bad := range []func() (string, error){
		func() (string, error) { return mintToken("pum_sk_nope", "a", "b", time.Minute, time.Now()) },
		func() (string, error) { return mintToken(secret, "no spaces", "b", time.Minute, time.Now()) },
		func() (string, error) { return mintToken(secret, "a", "b", 30*time.Second, time.Now()) },
	} {
		if _, err := bad(); err == nil {
			t.Error("accepted bad input")
		}
	}
}

func TestIssue(t *testing.T) {
	secret := loadVectors(t)[0].Secret
	const passcode = "correct horse battery"
	if s, _ := issue([]byte(`{"room":"standup","passcode":"wrong passcode!"}`), secret, passcode); s != 401 {
		t.Errorf("wrong passcode: %d", s)
	}
	if s, _ := issue([]byte(`not json`), secret, passcode); s != 400 {
		t.Errorf("not json: %d", s)
	}
	if s, _ := issue([]byte(`{"room":"bad room","passcode":"correct horse battery"}`), secret, passcode); s != 400 {
		t.Errorf("bad room: %d", s)
	}
	if s, _ := issue([]byte(`{}`), "", passcode); s != 500 {
		t.Errorf("no secret: %d", s)
	}
	if s, _ := issue([]byte(`{}`), secret, "short"); s != 500 {
		t.Errorf("short passcode: %d", s)
	}
	s, out := issue([]byte(`{"room":"standup","passcode":"correct horse battery","identity":"admin"}`), secret, passcode)
	if s != 200 {
		t.Fatalf("status %d %v", s, out)
	}
	c := claimsOf(t, out["token"])
	if c["room"] != "standup" || c["sub"] != out["identity"] || !regexp.MustCompile(`^guest-[0-9a-f]{8}$`).MatchString(out["identity"]) {
		t.Errorf("claims %v", c)
	}
}
