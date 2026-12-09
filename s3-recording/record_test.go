package main

import (
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/purple-computer/purpleume-go-sdk/rtc"
)

func TestRecordingNameIsSafe(t *testing.T) {
	got := recordingName(1500*time.Millisecond, "a/b", "../../etc/x", `v\i`)
	if got != "001500-a_b-.._.._etc_x-v_i.mkv" {
		t.Fatalf("name = %q", got)
	}
	if strings.ContainsAny(got, `/\`) || filepath.Base(got) != got {
		t.Fatalf("name %q leaves the directory", got)
	}
	if got := recordingName(0, "user-7", "camera", "video"); got != "000000-user-7-camera-video.mkv" {
		t.Fatalf("name = %q", got)
	}
}

// Concealed video is never written, and writing starts again only with a
// keyframe once it is lifted.
func TestVideoGate(t *testing.T) {
	key := &rtc.Sample{Keyframe: true}
	delta := &rtc.Sample{}
	lost := &rtc.Sample{Lost: 2}
	steps := []struct {
		name      string
		s         *rtc.Sample
		concealed bool
		write     bool
		change    concealChange
	}{
		{"a delta frame first", delta, false, false, concealSame},
		{"the first keyframe", key, false, true, concealSame},
		{"a delta frame", delta, false, true, concealSame},
		{"concealed", delta, true, false, concealStarted},
		{"a keyframe while concealed", key, true, false, concealSame},
		{"lifted, a delta frame", delta, false, false, concealLifted},
		{"lifted, a keyframe", key, false, true, concealSame},
		{"packets lost", lost, false, false, concealSame},
		{"a delta frame after the loss", delta, false, false, concealSame},
		{"a keyframe after the loss", key, false, true, concealSame},
	}
	g := videoGate{video: true, wantKey: true}
	for _, st := range steps {
		write, change := g.next(st.s, st.concealed)
		if write != st.write || change != st.change {
			t.Fatalf("%s: write %t, change %d; want %t, %d", st.name, write, change, st.write, st.change)
		}
		if g.askKeyframe() && st.concealed {
			t.Fatalf("%s: asks for a keyframe while concealed", st.name)
		}
	}

	audio := videoGate{}
	if write, _ := audio.next(delta, true); !write {
		t.Fatal("audio is not written")
	}
}
