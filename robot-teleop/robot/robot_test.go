package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"
)

// fakeMotor records what the driver asked for.
type fakeMotor struct{ calls []string }

func (m *fakeMotor) Drive(l, a float64) {
	m.calls = append(m.calls, fmt.Sprintf("drive %+.2f %+.2f", l, a))
}
func (m *fakeMotor) Stop(reason string) { m.calls = append(m.calls, "stop: "+reason) }

// clock is a made-up time the test moves forward.
type clock struct{ t time.Time }

func (c *clock) now() time.Time      { return c.t }
func (c *clock) add(d time.Duration) { c.t = c.t.Add(d) }
func newTestDriver() (*Driver, *fakeMotor, *clock) {
	m, c := &fakeMotor{}, &clock{t: time.Unix(1_700_000_000, 0)}
	d := NewDriver(m, 500*time.Millisecond)
	d.now = c.now
	d.started = c.t
	return d, m, c
}

func TestParseCommand(t *testing.T) {
	c, err := ParseCommand(`{"linear":0.5,"angular":-3}`)
	if err != nil || c.Linear != 0.5 || c.Angular != -1 {
		t.Errorf("got %+v, %v", c, err)
	}
	for _, bad := range []string{``, `hello`, `{"linear":"fast"}`, `[1,2]`} {
		if _, err := ParseCommand(bad); err == nil {
			t.Errorf("%q accepted", bad)
		}
	}
}

func TestDriverFollowsCommandsAndStopsWhenTheyStop(t *testing.T) {
	d, m, c := newTestDriver()
	if err := d.Command("op-a", `{"linear":0.4,"angular":0.1}`); err != nil {
		t.Fatal(err)
	}
	c.add(300 * time.Millisecond)
	d.Tick() // within the timeout: keeps going
	c.add(300 * time.Millisecond)
	d.Tick() // 600 ms since the command: stop
	d.Tick() // stops once
	want := []string{"drive +0.40 +0.10", "stop: no command for 500ms"}
	if !slices.Equal(m.calls, want) {
		t.Errorf("motor calls %q, want %q", m.calls, want)
	}
	if tel := d.Telemetry(); !tel.Stopped || tel.Linear != 0 || tel.Controller != "op-a" {
		t.Errorf("telemetry %+v", tel)
	}
}

func TestZeroCommandStops(t *testing.T) {
	d, m, _ := newTestDriver()
	_ = d.Command("op-a", `{"linear":1,"angular":0}`)
	_ = d.Command("op-a", `{"linear":0,"angular":0}`)
	if got := m.calls[len(m.calls)-1]; got != "stop: operator released the controls" {
		t.Errorf("last call %q", got)
	}
}

func TestOnlyTheControllerDrives(t *testing.T) {
	d, m, _ := newTestDriver()
	_ = d.Command("op-a", `{"linear":0.2,"angular":0}`)
	if err := d.Command("op-b", `{"linear":-1,"angular":0}`); err == nil {
		t.Error("a second sender was followed")
	}
	d.Left("op-b") // not the controller: nothing happens
	d.Left("op-a")
	if err := d.Command("op-b", `{"linear":-0.3,"angular":0}`); err != nil {
		t.Errorf("after the controller left: %v", err)
	}
	want := []string{"drive +0.20 +0.00", "stop: operator left", "drive -0.30 +0.00"}
	if !slices.Equal(m.calls, want) {
		t.Errorf("motor calls %q, want %q", m.calls, want)
	}
}

func TestReconnectingStopsAndIgnoresCommands(t *testing.T) {
	d, m, _ := newTestDriver()
	_ = d.Command("op-a", `{"linear":0.5,"angular":0}`)
	d.Pause("reconnecting")
	if err := d.Command("op-a", `{"linear":0.5,"angular":0}`); err == nil {
		t.Error("command followed while reconnecting")
	}
	d.Resume()
	if err := d.Command("op-a", `{"linear":0.6,"angular":0}`); err != nil {
		t.Error(err)
	}
	want := []string{"drive +0.50 +0.00", "stop: reconnecting", "drive +0.60 +0.00"}
	if !slices.Equal(m.calls, want) {
		t.Errorf("motor calls %q, want %q", m.calls, want)
	}
}

// ivf builds an IVF stream with the given frames.
func ivf(frames ...[]byte) []byte {
	var b bytes.Buffer
	head := make([]byte, 32)
	copy(head, "DKIF")
	binary.LittleEndian.PutUint16(head[6:], 32)
	copy(head[8:], "VP80")
	b.Write(head)
	for i, f := range frames {
		fh := make([]byte, 12)
		binary.LittleEndian.PutUint32(fh, uint32(len(f)))
		binary.LittleEndian.PutUint64(fh[4:], uint64(i))
		b.Write(fh)
		b.Write(f)
	}
	return b.Bytes()
}

func TestIVFReader(t *testing.T) {
	r, err := newIVFReader(bytes.NewReader(ivf([]byte("one"), []byte("second"))))
	if err != nil {
		t.Fatal(err)
	}
	if r.fourcc != "VP80" {
		t.Errorf("fourcc %q", r.fourcc)
	}
	for _, want := range []string{"one", "second"} {
		f, err := r.next()
		if err != nil || string(f) != want {
			t.Fatalf("frame %q, %v; want %q", f, err, want)
		}
	}
	if _, err := r.next(); !errors.Is(err, io.EOF) {
		t.Errorf("end: %v", err)
	}
	if _, err := newIVFReader(strings.NewReader(strings.Repeat("x", 32))); err == nil {
		t.Error("a stream without DKIF was read")
	}
}

func TestFFmpegArgs(t *testing.T) {
	test := strings.Join(ffmpegArgs(cameraConfig{device: "test", size: "640x480", fps: 30, bitrate: "800k"}), " ")
	for _, want := range []string{"-f lavfi -i testsrc2=size=640x480:rate=30", "-c:v libvpx", "-g 30", "-f ivf pipe:1"} {
		if !strings.Contains(test, want) {
			t.Errorf("test pattern args lack %q: %s", want, test)
		}
	}
	cam := strings.Join(ffmpegArgs(cameraConfig{device: "/dev/video0", size: "1280x720", fps: 15, bitrate: "1M"}), " ")
	if !strings.Contains(cam, "-f v4l2 -framerate 15 -video_size 1280x720 -i /dev/video0") || strings.Contains(cam, "lavfi") {
		t.Errorf("camera args: %s", cam)
	}
	if (cameraConfig{size: "big", fps: 30}).check() == nil || (cameraConfig{size: "640x480", fps: 0}).check() == nil {
		t.Error("bad camera settings accepted")
	}
}

func TestTokenSource(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct{ Robot string }
		_ = json.NewDecoder(r.Body).Decode(&body)
		if r.URL.Path != "/api/robot-token" || r.Header.Get("authorization") != "Bearer robot passcode 123" {
			w.WriteHeader(401)
			_, _ = w.Write([]byte(`{"error":"wrong robot passcode"}`))
			return
		}
		_, _ = w.Write([]byte(`{"token":"t-` + body.Robot + `"}`))
	}))
	defer srv.Close()
	tok, err := tokenSource{server: srv.URL, robot: "robot-07", passcode: "robot passcode 123"}.get(context.Background())
	if err != nil || tok != "t-robot-07" {
		t.Errorf("token %q, %v", tok, err)
	}
	_, err = tokenSource{server: srv.URL, robot: "robot-07", passcode: "nope"}.get(context.Background())
	if err == nil || !strings.Contains(err.Error(), "wrong robot passcode") {
		t.Errorf("wrong passcode: %v", err)
	}
}
