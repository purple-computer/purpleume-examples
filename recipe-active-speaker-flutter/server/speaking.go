package main

import (
	"slices"
	"sync"
	"time"
)

// Detector decides who is speaking from the size of their Opus packets.
//
// The service does not decode audio. A browser or a phone encodes speech
// with a variable bitrate: silence and steady background noise come out as
// small packets (a few kbit/s), speech as large ones (20 kbit/s and more).
// So the bitrate of a microphone track, smoothed, is a voice activity signal
// that costs no decoding. Someone counts as speaking after OnHold above the
// threshold and stops after OffHold below it, so short pauses between words
// do not make the highlight flicker.
type Detector struct {
	ThresholdKbps float64
	OnHold        time.Duration
	OffHold       time.Duration

	mu     sync.Mutex
	voices map[string]*voice
}

type voice struct {
	kbps     float64 // smoothed
	last     time.Time
	since    time.Time // when the level crossed the threshold the other way
	speaking bool
}

func NewDetector(thresholdKbps float64) *Detector {
	return &Detector{ThresholdKbps: thresholdKbps, OnHold: 150 * time.Millisecond, OffHold: 600 * time.Millisecond, voices: map[string]*voice{}}
}

// Feed takes one Opus packet of identity's microphone and reports whether
// the set of speakers changed.
func (d *Detector) Feed(identity string, bytes int, dur time.Duration, now time.Time) bool {
	if dur <= 0 {
		return false
	}
	kbps := float64(bytes*8) / float64(dur.Milliseconds())
	d.mu.Lock()
	defer d.mu.Unlock()
	v := d.voices[identity]
	if v == nil {
		v = &voice{kbps: kbps, since: now}
		d.voices[identity] = v
	}
	// An exponential average over roughly the last 100 ms of 20 ms packets.
	v.kbps += 0.3 * (kbps - v.kbps)
	v.last = now
	return d.update(v, v.kbps >= d.ThresholdKbps, now)
}

// update moves v towards loud (or quiet) after the hold time.
func (d *Detector) update(v *voice, loud bool, now time.Time) bool {
	if loud == v.speaking {
		v.since = now
		return false
	}
	hold := d.OnHold
	if v.speaking {
		hold = d.OffHold
	}
	if now.Sub(v.since) < hold {
		return false
	}
	v.speaking, v.since = loud, now
	return true
}

// Tick ends the speaking of anyone whose packets stopped (a muted or
// unpublished microphone sends none) and reports whether that changed
// anything. Call it a few times a second.
func (d *Detector) Tick(now time.Time) bool {
	d.mu.Lock()
	defer d.mu.Unlock()
	changed := false
	for _, v := range d.voices {
		if v.speaking && now.Sub(v.last) >= d.OffHold {
			v.speaking, v.since = false, now
			changed = true
		}
	}
	return changed
}

// Remove forgets identity (the track ended or the person left).
func (d *Detector) Remove(identity string) bool {
	d.mu.Lock()
	defer d.mu.Unlock()
	v := d.voices[identity]
	delete(d.voices, identity)
	return v != nil && v.speaking
}

// Speaking is the identities speaking now, sorted.
func (d *Detector) Speaking() []string {
	d.mu.Lock()
	defer d.mu.Unlock()
	out := []string{}
	for id, v := range d.voices {
		if v.speaking {
			out = append(out, id)
		}
	}
	slices.Sort(out)
	return out
}
