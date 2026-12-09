package main

import (
	"encoding/binary"
	"io"
	"time"
)

// oggOpus writes Opus packets into an Ogg Opus file (RFC 7845) as they
// arrive, without decoding them. Pauses in the speaker's audio (mute, a
// dropped packet run, a reconnection) are filled with Opus silence, so a
// file plays for as long as the speaker was in the recording and every
// moment in it is at the same distance from its start as in the call.
type oggOpus struct {
	w        io.Writer
	serial   uint32
	seq      uint32 // page sequence number
	granule  uint64 // 48 kHz samples written, including the pre-skip
	started  bool
	nextTS   uint32 // the RTP timestamp the next packet should have
	pending  [][]byte
	segments int
}

const (
	opusRate = 48000
	preSkip  = 312 // samples a decoder drops at the start; libopus's usual value
	// A 20 ms Opus packet of silence (CELT, full band, one frame).
	silenceSamples = 960
	// Pauses longer than this are filled only up to it: the recorder leaves
	// a room that stays empty, so a longer one means something odd.
	maxFill = 10 * time.Minute
	// One page every second of audio, so a file killed mid-way loses at
	// most a second.
	packetsPerPage = 50
)

var opusSilence = []byte{0xf8, 0xff, 0xfe}

func newOggOpus(w io.Writer, serial uint32) (*oggOpus, error) {
	o := &oggOpus{w: w, serial: serial}
	head := make([]byte, 19)
	copy(head, "OpusHead")
	head[8] = 1 // version
	head[9] = 1 // channels: voice, mono
	binary.LittleEndian.PutUint16(head[10:], preSkip)
	binary.LittleEndian.PutUint32(head[12:], opusRate) // the input rate, informational
	// head[16:18] output gain 0, head[18] mapping family 0
	if err := o.page([][]byte{head}, 0, 0x02); err != nil {
		return nil, err
	}
	vendor := "purpleume podcast-recorder"
	tags := make([]byte, 8+4+len(vendor)+4)
	copy(tags, "OpusTags")
	binary.LittleEndian.PutUint32(tags[8:], uint32(len(vendor)))
	copy(tags[12:], vendor)
	if err := o.page([][]byte{tags}, 0, 0); err != nil {
		return nil, err
	}
	o.granule = preSkip
	return o, nil
}

// write adds one Opus packet with its RTP timestamp (48 kHz units).
func (o *oggOpus) write(packet []byte, timestamp uint32) error {
	samples := uint64(opusSamples(packet))
	if samples == 0 {
		return nil // not a valid Opus packet
	}
	if o.started {
		// The difference as a signed number handles the wrap-around of the
		// 32-bit timestamp; a packet from the past is left out.
		gap := int32(timestamp - o.nextTS)
		if gap < 0 {
			return nil
		}
		fill := min(int64(gap)/silenceSamples, int64(maxFill/(20*time.Millisecond)))
		for range fill {
			if err := o.add(opusSilence, silenceSamples); err != nil {
				return err
			}
		}
	}
	o.started = true
	o.nextTS = timestamp + uint32(samples)
	return o.add(packet, samples)
}

func (o *oggOpus) add(packet []byte, samples uint64) error {
	need := len(packet)/255 + 1 // lacing values of this packet
	if len(o.pending) == packetsPerPage || o.segments+need > 255 {
		if err := o.flush(); err != nil {
			return err
		}
	}
	o.pending = append(o.pending, packet)
	o.segments += need
	o.granule += samples
	return nil
}

// flush writes the packets held back as one page.
func (o *oggOpus) flush() error {
	if len(o.pending) == 0 {
		return nil
	}
	err := o.page(o.pending, o.granule, 0)
	o.pending, o.segments = o.pending[:0], 0
	return err
}

// close writes what is held back as the last page of the file.
func (o *oggOpus) close() error {
	if len(o.pending) == 0 {
		// An empty last page, so that players know the file is complete.
		return o.page(nil, o.granule, 0x04)
	}
	err := o.page(o.pending, o.granule, 0x04)
	o.pending, o.segments = nil, 0
	return err
}

// duration is how much audio has been written.
func (o *oggOpus) duration() time.Duration {
	return time.Duration(o.granule-preSkip) * time.Second / opusRate
}

func (o *oggOpus) page(packets [][]byte, granule uint64, flags byte) error {
	var lacing []byte
	size := 0
	for _, p := range packets {
		for n := len(p); ; n -= 255 {
			if n < 255 {
				lacing = append(lacing, byte(n))
				break
			}
			lacing = append(lacing, 255)
		}
		size += len(p)
	}
	b := make([]byte, 27, 27+len(lacing)+size)
	copy(b, "OggS")
	b[5] = flags
	binary.LittleEndian.PutUint64(b[6:], granule)
	binary.LittleEndian.PutUint32(b[14:], o.serial)
	binary.LittleEndian.PutUint32(b[18:], o.seq)
	b[26] = byte(len(lacing))
	b = append(b, lacing...)
	for _, p := range packets {
		b = append(b, p...)
	}
	binary.LittleEndian.PutUint32(b[22:], oggCRC(b))
	o.seq++
	_, err := o.w.Write(b)
	return err
}

// opusSamples is how many 48 kHz samples an Opus packet holds (RFC 6716,
// section 3.1), 0 if it is not a valid packet.
func opusSamples(p []byte) int {
	if len(p) == 0 {
		return 0
	}
	config := p[0] >> 3
	var frame int // samples of one frame
	switch {
	case config < 12: // SILK: 10, 20, 40, 60 ms
		frame = []int{480, 960, 1920, 2880}[config%4]
	case config < 16: // hybrid: 10, 20 ms
		frame = []int{480, 960}[config%2]
	default: // CELT: 2.5, 5, 10, 20 ms
		frame = []int{120, 240, 480, 960}[config%4]
	}
	frames := 1
	switch p[0] & 3 {
	case 1, 2:
		frames = 2
	case 3:
		if len(p) < 2 {
			return 0
		}
		frames = int(p[1] & 0x3f)
	}
	if n := frames * frame; n <= 5760 { // at most 120 ms
		return n
	}
	return 0
}

var crcTable = func() (t [256]uint32) {
	for i := range t {
		r := uint32(i) << 24
		for range 8 {
			if r&0x80000000 != 0 {
				r = r<<1 ^ 0x04c11db7
			} else {
				r <<= 1
			}
		}
		t[i] = r
	}
	return
}()

// oggCRC is the checksum of an Ogg page, computed with the field set to 0.
func oggCRC(b []byte) uint32 {
	var c uint32
	for _, x := range b {
		c = c<<8 ^ crcTable[byte(c>>24)^x]
	}
	return c
}
