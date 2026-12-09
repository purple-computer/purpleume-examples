package main

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/purple-computer/purpleume-go-sdk/rtc"
)

// A track keeps its time whatever the network or a busy machine does: the
// sound of a stream would no longer match its picture otherwise.
func TestTimeline(t *testing.T) {
	const ms = time.Millisecond
	for name, c := range map[string]struct {
		arrives  func(captured time.Duration) time.Duration // delay of the sample
		captured func(i time.Duration) time.Duration        // real time of sample i, 20 ms apart on the publisher's clock
	}{
		"steady": {},
		"nothing is read for 1.9 s": {arrives: func(at time.Duration) time.Duration {
			return max(0, 11900*ms-at) * btoi(at > 10*time.Second)
		}},
		"nothing is read for 0.8 s": {arrives: func(at time.Duration) time.Duration {
			return max(0, 10800*ms-at) * btoi(at > 10*time.Second)
		}},
		"the first sample is late": {arrives: func(at time.Duration) time.Duration { return 600 * ms * btoi(at == 0) }},
		"the publisher's clock stands still for 0.7 s": {captured: func(i time.Duration) time.Duration {
			return i*20*ms + 700*ms*btoi(i > 500)
		}},
		"the publisher's clock is slow": {captured: func(i time.Duration) time.Duration { return i * 20 * ms * 1001 / 1000 }},
		"the publisher's clock is fast": {captured: func(i time.Duration) time.Duration { return i * 20 * ms * 999 / 1000 }},
	} {
		t.Run(name, func(t *testing.T) {
			var l timeline
			var now, last time.Duration
			for i := time.Duration(0); i < 3000; i++ {
				real := i * 20 * ms
				if c.captured != nil {
					real = c.captured(i)
				}
				arrival := real + 30*ms
				if c.arrives != nil {
					arrival += c.arrives(real)
				}
				now = max(now, arrival)
				at := l.next(&rtc.Sample{Timestamp: uint32(4_294_900_000 + i*960)}, rtc.CodecOpus, now)
				if at < last {
					t.Fatalf("sample %d goes back from %v to %v", i, last, at)
				}
				last = at
				if off := at - real; i > 1500 && (off < -60*ms || off > 60*ms) {
					t.Fatalf("sample %d of %v is at %v, %v off", i, real, at, off)
				}
			}
		})
	}
}

func btoi(b bool) time.Duration {
	if b {
		return 1
	}
	return 0
}

// mkvSummary is what readMKV finds in a file.
type mkvSummary struct {
	docType       string
	codecID       string
	width, height int
	frames        int
	keyframes     int
	first, last   time.Duration // timestamps of the first and the last frame
	data          [][]byte      // the frames
}

// readMKV reads the files that mkvWriter writes: one track, a segment and
// clusters of unknown size, frames in SimpleBlocks. It checks that the
// timestamps never go back.
func readMKV(b []byte) (mkvSummary, error) {
	var m mkvSummary
	var cluster time.Duration
	started := false
	for pos := 0; pos < len(b); {
		id, n := readVint(b[pos:], true)
		if n == 0 {
			return m, fmt.Errorf("bad element id at %d", pos)
		}
		pos += n
		size, n := readVint(b[pos:], false)
		if n == 0 {
			return m, fmt.Errorf("bad element size at %d", pos)
		}
		pos += n
		unknown := size == 1<<(7*n)-1
		switch id {
		case 0x1A45DFA3, 0x18538067, 0x1654AE6B, 0xAE, 0xE0, 0x1F43B675: // containers: read their children
			continue
		}
		if unknown {
			return m, fmt.Errorf("element %x of unknown size", id)
		}
		if pos+int(size) > len(b) {
			break // the program was killed in the middle of a frame
		}
		body := b[pos : pos+int(size)]
		pos += int(size)
		num := func() int {
			v := 0
			for _, c := range body {
				v = v<<8 | int(c)
			}
			return v
		}
		switch id {
		case 0x4282:
			m.docType = string(body)
		case 0x86:
			m.codecID = string(body)
		case 0xB0:
			m.width = num()
		case 0xBA:
			m.height = num()
		case 0xE7:
			cluster = time.Duration(num()) * time.Millisecond
		case 0xA3:
			if len(body) < 4 {
				return m, errors.New("short block")
			}
			at := cluster + time.Duration(int16(binary.BigEndian.Uint16(body[1:])))*time.Millisecond
			if started && at < m.last {
				return m, fmt.Errorf("frame %d goes back from %v to %v", m.frames, m.last, at)
			}
			if !started {
				m.first, started = at, true
			}
			m.last = at
			m.frames++
			if body[3]&0x80 != 0 {
				m.keyframes++
			}
			m.data = append(m.data, body[4:])
		}
	}
	return m, nil
}

// readVint reads an EBML number; an id keeps its length marker.
func readVint(b []byte, keepMarker bool) (uint64, int) {
	if len(b) == 0 || b[0] == 0 {
		return 0, 0
	}
	n := 1
	for b[0]&(0x80>>(n-1)) == 0 {
		n++
	}
	if len(b) < n {
		return 0, 0
	}
	v := uint64(b[0])
	if !keepMarker {
		v &= uint64(0xff >> n)
	}
	for _, c := range b[1:n] {
		v = v<<8 | uint64(c)
	}
	return v, n
}

func TestMKVRoundTrip(t *testing.T) {
	vp8Key := []byte{0x10, 0x02, 0x00, 0x9d, 0x01, 0x2a, 0x80, 0x02, 0xe0, 0x01, 0xff} // 640x480
	for _, c := range []struct {
		codec     rtc.Codec
		id        string
		first     []byte
		next      []byte
		key, step bool
	}{
		{rtc.CodecOpus, "A_OPUS", []byte{0xfc, 1, 2}, []byte{0xfc, 3, 4}, true, true},
		{rtc.CodecVP8, "V_VP8", vp8Key, []byte{0x11, 0, 0}, false, false},
	} {
		info := mkvTrack{codec: c.codec}
		if c.codec != rtc.CodecOpus {
			var err error
			if info, err = describe(c.codec, c.first); err != nil {
				t.Fatal(err)
			}
		}
		var buf bytes.Buffer
		w, err := newMKV(&buf, info)
		if err != nil {
			t.Fatal(err)
		}
		const n = 400 // 8 s at 50 frames a second: more than one cluster
		for i := range n {
			s := &rtc.Sample{Data: c.next, Keyframe: c.key || i%100 == 0}
			if i == 0 {
				s.Data, s.Keyframe = c.first, true
			}
			if err := w.write(0, time.Duration(i)*20*time.Millisecond, s); err != nil {
				t.Fatal(err)
			}
		}
		m, err := readMKV(buf.Bytes())
		if err != nil {
			t.Fatalf("%s: %v", c.codec, err)
		}
		if m.docType != "matroska" || m.codecID != c.id || m.frames != n || m.last != (n-1)*20*time.Millisecond {
			t.Fatalf("%s: %+v", c.codec, m)
		}
		if c.codec == rtc.CodecVP8 && (m.width != 640 || m.height != 480 || m.keyframes != 4) {
			t.Fatalf("vp8: %dx%d, %d keyframes", m.width, m.height, m.keyframes)
		}
	}
}

// TestRecordings checks the files of a recording without ffmpeg:
//
//	RECORDINGS=recordings go test -run TestRecordings -v
func TestRecordings(t *testing.T) {
	dir := os.Getenv("RECORDINGS")
	if dir == "" {
		t.Skip("set RECORDINGS to a directory of recordings")
	}
	names, _ := filepath.Glob(filepath.Join(dir, "*.mkv"))
	if len(names) == 0 {
		t.Fatalf("no .mkv files in %s", dir)
	}
	for _, name := range names {
		b, err := os.ReadFile(name)
		if err != nil {
			t.Fatal(err)
		}
		m, err := readMKV(b)
		if err != nil {
			t.Errorf("%s: %v", name, err)
			continue
		}
		if m.frames == 0 || m.keyframes == 0 {
			t.Errorf("%s: %d frames, %d keyframes", name, m.frames, m.keyframes)
		}
		var audio time.Duration
		if m.codecID == "A_OPUS" {
			for _, p := range m.data {
				audio += rtc.OpusDuration(p)
			}
		}
		t.Logf("%s: %s %dx%d, %d frames (%d keyframes), %v to %v, Opus audio %v",
			filepath.Base(name), m.codecID, m.width, m.height, m.frames, m.keyframes,
			m.first.Round(time.Millisecond), m.last.Round(time.Millisecond), audio)
	}
}
