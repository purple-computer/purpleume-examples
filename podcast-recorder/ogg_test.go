package main

import (
	"bytes"
	"encoding/binary"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// page is one parsed Ogg page.
type page struct {
	flags   byte
	granule uint64
	seq     uint32
	packets [][]byte
}

// readPages parses a file and checks each page's checksum.
func readPages(t *testing.T, b []byte) []page {
	t.Helper()
	var pages []page
	var partial []byte
	for len(b) > 0 {
		if len(b) < 27 || string(b[:4]) != "OggS" {
			t.Fatalf("not an Ogg page at %d bytes from the end", len(b))
		}
		n := int(b[26])
		size := 27 + n
		for _, l := range b[27 : 27+n] {
			size += int(l)
		}
		raw := append([]byte(nil), b[:size]...)
		want := binary.LittleEndian.Uint32(raw[22:])
		binary.LittleEndian.PutUint32(raw[22:], 0)
		if got := oggCRC(raw); got != want {
			t.Fatalf("page %d: checksum %08x, want %08x", len(pages), got, want)
		}
		p := page{flags: b[5], granule: binary.LittleEndian.Uint64(b[6:]), seq: binary.LittleEndian.Uint32(b[18:])}
		body := b[27+n : size]
		for _, l := range b[27 : 27+n] {
			partial = append(partial, body[:l]...)
			body = body[l:]
			if l < 255 {
				p.packets = append(p.packets, partial)
				partial = nil
			}
		}
		pages = append(pages, p)
		b = b[size:]
	}
	return pages
}

// voice is a 20 ms SILK packet (config 1), as browsers send for speech.
func voice(n int) []byte { return append([]byte{0x08}, bytes.Repeat([]byte{byte(n)}, 60)...) }

func TestOggHeadersAndPackets(t *testing.T) {
	var buf bytes.Buffer
	o, err := newOggOpus(&buf, 7)
	if err != nil {
		t.Fatal(err)
	}
	ts := uint32(123456)
	for i := range 120 { // 2.4 s
		if err := o.write(voice(i), ts); err != nil {
			t.Fatal(err)
		}
		ts += 960
	}
	if err := o.close(); err != nil {
		t.Fatal(err)
	}
	pages := readPages(t, buf.Bytes())
	if string(pages[0].packets[0][:8]) != "OpusHead" || pages[0].flags != 0x02 {
		t.Fatalf("first page: %q flags %x", pages[0].packets[0][:8], pages[0].flags)
	}
	if string(pages[1].packets[0][:8]) != "OpusTags" {
		t.Fatalf("second page: %q", pages[1].packets[0][:8])
	}
	last := pages[len(pages)-1]
	if last.flags != 0x04 {
		t.Fatalf("last page flags %x, want end of stream", last.flags)
	}
	if want := uint64(preSkip + 120*960); last.granule != want {
		t.Fatalf("granule %d, want %d", last.granule, want)
	}
	var audio [][]byte
	for i, p := range pages[2:] {
		if p.seq != uint32(i+2) {
			t.Fatalf("page sequence %d at %d", p.seq, i+2)
		}
		audio = append(audio, p.packets...)
	}
	if len(audio) != 120 || !bytes.Equal(audio[5], voice(5)) {
		t.Fatalf("%d packets came back", len(audio))
	}
	if d := o.duration(); d != 2400*time.Millisecond {
		t.Fatalf("duration %s", d)
	}
}

func TestOggFillsPausesWithSilence(t *testing.T) {
	var buf bytes.Buffer
	o, _ := newOggOpus(&buf, 1)
	_ = o.write(voice(1), 0)
	// The speaker muted for one second: the next packet's timestamp jumps.
	_ = o.write(voice(2), 960+48000)
	// A late copy of an old packet is left out.
	_ = o.write(voice(3), 960)
	_ = o.close()
	var audio [][]byte
	for _, p := range readPages(t, buf.Bytes())[2:] {
		audio = append(audio, p.packets...)
	}
	if len(audio) != 52 { // 1 + 50 x 20 ms of silence + 1
		t.Fatalf("%d packets, want 52", len(audio))
	}
	if !bytes.Equal(audio[1], opusSilence) || !bytes.Equal(audio[51], voice(2)) {
		t.Fatal("the pause is not silence between the two packets")
	}
	if d := o.duration(); d != 1040*time.Millisecond {
		t.Fatalf("duration %s, want 1.04s: the file keeps the speaker's timeline", d)
	}
}

func TestOggTimestampWrapAround(t *testing.T) {
	var buf bytes.Buffer
	o, _ := newOggOpus(&buf, 1)
	_ = o.write(voice(1), 0xffffffff-959)
	_ = o.write(voice(2), 0) // the 32-bit timestamp wrapped: the very next packet
	if d := o.duration(); d != 40*time.Millisecond {
		t.Fatalf("duration %s after the wrap", d)
	}
}

func TestOpusSamples(t *testing.T) {
	for _, c := range []struct {
		packet []byte
		want   int
	}{
		{[]byte{0x08}, 960},             // SILK 20 ms
		{[]byte{0x18}, 2880},            // SILK 60 ms
		{[]byte{0xf8, 0xff, 0xfe}, 960}, // CELT 20 ms
		{[]byte{0x09}, 1920},            // two frames of 20 ms
		{[]byte{0x0b, 0x03}, 2880},      // code 3, three frames
		{[]byte{0x0b, 0x3f}, 0},         // 63 frames: more than 120 ms
		{nil, 0},
	} {
		if got := opusSamples(c.packet); got != c.want {
			t.Errorf("%x: %d samples, want %d", c.packet, got, c.want)
		}
	}
}

// TestRecordings checks real recordings: RECORDINGS=recordings go test -run TestRecordings -v
func TestRecordings(t *testing.T) {
	dir := os.Getenv("RECORDINGS")
	if dir == "" {
		t.Skip("set RECORDINGS to a recordings directory")
	}
	files, _ := filepath.Glob(filepath.Join(dir, "*", "*", "*.ogg"))
	if len(files) == 0 {
		t.Fatal("no .ogg files")
	}
	for _, f := range files {
		b, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		pages := readPages(t, b)
		last := pages[len(pages)-1]
		t.Logf("%s: %d pages, %s of audio, complete: %t", f, len(pages), time.Duration(last.granule-preSkip)*time.Second/opusRate, last.flags&0x04 != 0)
	}
}
