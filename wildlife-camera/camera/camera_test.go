package main

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"
)

var start = []byte{0, 0, 0, 1}

func nal(b ...byte) []byte { return append(slices.Clone(start), b...) }

func TestFrameReaderCutsPictures(t *testing.T) {
	sps := nal(0x67, 0x42, 0xc0, 0x1f)
	pps := nal(0x68, 0xce, 0x3c, 0x80)
	aud := nal(0x09, 0xf0)
	idrA := nal(0x65, 0x88, 0x84) // first slice of the keyframe (first_mb_in_slice 0)
	idrB := nal(0x65, 0x00, 0x21) // second slice of the same picture
	p1 := nal(0x41, 0x9a, 0x02)
	p2 := nal(0x41, 0x9b, 0x04)
	stream := bytes.Join([][]byte{aud, sps, pps, idrA, idrB, aud, p1, p2}, nil)

	f, err := newFrameReader(bytes.NewReader(stream))
	if err != nil {
		t.Fatal(err)
	}
	want := [][]byte{
		bytes.Join([][]byte{sps, pps, idrA, idrB}, nil), // without the delimiter
		p1,
		p2,
	}
	for i, w := range want {
		got, err := f.Next()
		if err != nil {
			t.Fatalf("picture %d: %v", i, err)
		}
		if !bytes.Equal(got, w) {
			t.Fatalf("picture %d:\n got %x\nwant %x", i, got, w)
		}
	}
	if _, err := f.Next(); !errors.Is(err, io.EOF) {
		t.Fatalf("after the last picture: %v", err)
	}
}

func TestFrameReaderRefusesOtherData(t *testing.T) {
	f, err := newFrameReader(strings.NewReader("Setting pipeline to PAUSED ..."))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.Next(); err == nil || errors.Is(err, io.EOF) {
		t.Fatalf("want an error for text, got %v", err)
	}
}

func TestIdleClock(t *testing.T) {
	t0 := time.Date(2026, 5, 1, 6, 0, 0, 0, time.UTC)
	c := newIdleClock(30*time.Second, t0)
	if c.leave(0, t0.Add(29*time.Second)) {
		t.Fatal("left before the idle time, counted from joining")
	}
	if c.leave(1, t0.Add(31*time.Second)) {
		t.Fatal("left with a visitor in the room")
	}
	if c.leave(0, t0.Add(40*time.Second)) || c.leave(0, t0.Add(69*time.Second)) {
		t.Fatal("the count starts again when the last visitor leaves")
	}
	if !c.leave(0, t0.Add(70*time.Second)) {
		t.Fatal("should leave 30 s after the last visitor")
	}
}

func TestFetchStateAndToken(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer good-key" {
			http.Error(w, `{"error":"wrong device key"}`, http.StatusUnauthorized)
			return
		}
		switch r.Method + " " + r.URL.Path {
		case "GET /api/device/state":
			_, _ = w.Write([]byte(`{"stream":true}`))
		case "POST /api/device-token":
			_, _ = w.Write([]byte("tok.en.value\n"))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	ctx := context.Background()
	cfg := config{server: srv.URL + "/", deviceKey: "good-key"}
	if wanted, err := fetchState(ctx, cfg); err != nil || !wanted {
		t.Fatalf("state: %v %v", wanted, err)
	}
	if tok, err := fetchToken(ctx, cfg); err != nil || tok != "tok.en.value" {
		t.Fatalf("token: %q %v", tok, err)
	}
	cfg.deviceKey = "bad-key"
	if wanted, err := fetchState(ctx, cfg); err == nil || wanted || !strings.Contains(err.Error(), "401") {
		t.Fatalf("a wrong key: %v %v", wanted, err)
	}
}

func TestDefaultCameraCommand(t *testing.T) {
	args := strings.Fields(piCamera)
	for _, want := range []string{"--codec h264", "--profile baseline", "--inline", "--intra 30", "--output -"} {
		if !strings.Contains(strings.Join(args, " "), want) {
			t.Errorf("missing %q", want)
		}
	}
}
