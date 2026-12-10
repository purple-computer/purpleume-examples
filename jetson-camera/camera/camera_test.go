package main

import (
	"bytes"
	"context"
	"errors"
	"io"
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

func jetson() video {
	return video{Source: "csi", Device: "/dev/video0", Width: 1280, Height: 720, FPS: 30, Bitrate: 2_000_000, Encoder: "nvv4l2h264enc"}
}

func TestGstArgsHardwareEncoder(t *testing.T) {
	got := strings.Join(gstArgs(jetson()), " ")
	for _, want := range []string{
		"-q nvarguscamerasrc sensor-id=0 ! video/x-raw(memory:NVMM),width=1280,height=720,framerate=30/1,format=NV12 !",
		"nvv4l2h264enc profile=0 control-rate=1 bitrate=2000000 iframeinterval=30 idrinterval=30 insert-sps-pps=true",
		"h264parse config-interval=-1 ! video/x-h264,stream-format=byte-stream,alignment=au ! fdsink fd=1",
	} {
		if !strings.Contains(got, want) {
			t.Errorf("missing %q in\n%s", want, got)
		}
	}
	if strings.Contains(got, "x264enc ") || strings.Contains(got, "nvvidconv") {
		t.Errorf("the CSI camera goes to the hardware encoder in NVMM memory directly:\n%s", got)
	}
}

func TestGstArgsSoftwareEncoder(t *testing.T) {
	v := jetson()
	v.Source, v.Encoder, v.FPS, v.Bitrate = "usb", "x264enc", 15, 1_500_000
	got := strings.Join(gstArgs(v), " ")
	for _, want := range []string{
		"v4l2src device=/dev/video0 ! video/x-raw,width=1280,height=720,framerate=15/1 ! videoconvert",
		"x264enc tune=zerolatency speed-preset=ultrafast bframes=0 key-int-max=15 bitrate=1500 ! video/x-h264,profile=constrained-baseline",
	} {
		if !strings.Contains(got, want) {
			t.Errorf("missing %q in\n%s", want, got)
		}
	}
	v.Source = "test"
	if got := strings.Join(gstArgs(v), " "); !strings.Contains(got, "videotestsrc is-live=true") || strings.Contains(got, "nvvidconv") {
		t.Errorf("test source: %s", got)
	}
}

func TestVideoCheck(t *testing.T) {
	if err := jetson().check(); err != nil {
		t.Fatal(err)
	}
	for _, change := range []func(*video){
		func(v *video) { v.Source = "rtsp" },
		func(v *video) { v.Encoder = "nvh264enc" },
		func(v *video) { v.Width = 1279 },
		func(v *video) { v.FPS = 0 },
		func(v *video) { v.Bitrate = 2000 },
	} {
		v := jetson()
		change(&v)
		if v.check() == nil {
			t.Errorf("%+v: want an error", v)
		}
	}
}

func TestCleanDetections(t *testing.T) {
	got, err := cleanDetections([]byte(`{"objects":[{"label":"person","score":0.91234,"box":[0.12345,0.3,0.2,0.55],"track_id":7}],"frame":12}`))
	if err != nil {
		t.Fatal(err)
	}
	if want := `{"objects":[{"label":"person","score":0.91,"box":[0.123,0.3,0.2,0.55]}]}`; got != want {
		t.Errorf("got  %s\nwant %s", got, want)
	}
	if got, err := cleanDetections([]byte(`{"objects":[]}`)); err != nil || got != `{"objects":[]}` {
		t.Errorf("an empty list clears the boxes: %q %v", got, err)
	}
	for _, bad := range []string{
		`not json`,
		`{"boxes":[]}`,
		`{"objects":[{"label":"","score":0.5,"box":[0,0,1,1]}]}`,
		`{"objects":[{"label":"cat","score":1.5,"box":[0,0,1,1]}]}`,
		`{"objects":[{"label":"cat","score":0.5,"box":[0,0,1,640]}]}`,
		`{"objects":[{"label":"` + strings.Repeat("x", 41) + `","score":0.5,"box":[0,0,1,1]}]}`,
	} {
		if _, err := cleanDetections([]byte(bad)); err == nil {
			t.Errorf("%s: want an error", bad)
		}
	}
	many := `{"objects":[` + strings.Repeat(`{"label":"bird","score":0.5,"box":[0,0,0.1,0.1]},`, 80) + `{"label":"bird","score":0.5,"box":[0,0,0.1,0.1]}]}`
	got, err = cleanDetections([]byte(many))
	if err != nil || strings.Count(got, `"bird"`) != maxObjects || len(got) > 4096 {
		t.Errorf("%d objects, %d bytes, %v", strings.Count(got, `"bird"`), len(got), err)
	}
}

func TestForwardDetectionsSendsOnlyTheNewest(t *testing.T) {
	sent := make(chan string, 10)
	send := func(_ context.Context, p string) error {
		sent <- p
		return nil
	}
	l := &latest{}
	tick := make(chan time.Time)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go forwardDetections(ctx, l, send, tick)

	l.set("a")
	l.set("b") // replaces a before the next tick
	tick <- time.Now()
	if got := <-sent; got != "b" {
		t.Fatalf("sent %q, want b", got)
	}
	tick <- time.Now() // nothing new: nothing sent
	l.set("c")
	tick <- time.Now()
	if got := <-sent; got != "c" {
		t.Fatalf("sent %q, want c", got)
	}
	tick <- time.Now() // the loop has handled the tick before: no extra message
	select {
	case got := <-sent:
		t.Fatalf("sent %q again", got)
	default:
	}
}
