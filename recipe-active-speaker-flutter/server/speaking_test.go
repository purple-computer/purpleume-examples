package main

import (
	"slices"
	"testing"
	"time"
)

// feed sends n packets of 20 ms with the given size, from t on, and returns
// the time after them.
func feed(d *Detector, id string, bytes, n int, t time.Time) time.Time {
	for range n {
		d.Feed(id, bytes, 20*time.Millisecond, t)
		t = t.Add(20 * time.Millisecond)
	}
	return t
}

func TestSpeechStartsAfterTheHoldAndEndsAfterThePause(t *testing.T) {
	d := NewDetector(16)
	t0 := time.Unix(0, 0)
	// Quiet: 6 bytes per 20 ms is 2.4 kbit/s.
	t1 := feed(d, "ana", 6, 50, t0)
	if len(d.Speaking()) != 0 {
		t.Fatal("quiet counted as speech")
	}
	// Speech: 80 bytes per 20 ms is 32 kbit/s. 100 ms is not enough yet.
	t2 := feed(d, "ana", 80, 5, t1)
	if len(d.Speaking()) != 0 {
		t.Fatal("speaking before the hold time")
	}
	t3 := feed(d, "ana", 80, 10, t2)
	if !slices.Equal(d.Speaking(), []string{"ana"}) {
		t.Fatalf("speaking = %v", d.Speaking())
	}
	// A 300 ms pause between words keeps the highlight.
	t4 := feed(d, "ana", 6, 15, t3)
	if !slices.Equal(d.Speaking(), []string{"ana"}) {
		t.Fatal("a short pause ended the speech")
	}
	feed(d, "ana", 6, 40, t4)
	if len(d.Speaking()) != 0 {
		t.Fatal("still speaking after a long pause")
	}
}

func TestATrackThatStopsSendingStopsSpeaking(t *testing.T) {
	d := NewDetector(16)
	t1 := feed(d, "bo", 80, 20, time.Unix(0, 0))
	if !slices.Equal(d.Speaking(), []string{"bo"}) {
		t.Fatal("not speaking")
	}
	if d.Tick(t1.Add(100 * time.Millisecond)) {
		t.Fatal("ended too early")
	}
	if !d.Tick(t1.Add(time.Second)) || len(d.Speaking()) != 0 {
		t.Fatal("muted microphone still speaking")
	}
}

func TestSeveralSpeakersSortedAndRemoved(t *testing.T) {
	d := NewDetector(16)
	t0 := time.Unix(0, 0)
	feed(d, "zoe", 80, 20, t0)
	feed(d, "ana", 80, 20, t0)
	feed(d, "max", 6, 20, t0)
	if got := d.Speaking(); !slices.Equal(got, []string{"ana", "zoe"}) {
		t.Fatalf("speaking = %v", got)
	}
	if !d.Remove("zoe") || d.Remove("max") {
		t.Fatal("Remove reports whether a speaker went away")
	}
	if got := d.Speaking(); !slices.Equal(got, []string{"ana"}) {
		t.Fatalf("speaking = %v", got)
	}
}
