package main

import (
	"encoding/binary"
	"errors"
	"io"
	"time"
)

// oggOpus writes an Ogg Opus file (RFC 7845) from Opus packets as they came
// from the room: nothing is decoded or encoded. One packet goes on one page.
type oggOpus struct {
	w       io.Writer
	serial  uint32
	seq     uint32
	granule uint64 // samples at 48 kHz up to the end of the last packet written
	pending []byte // the last packet, held back so that it can carry end-of-stream
	pendDur time.Duration
	closed  bool
}

// preSkip is how many samples a player drops at the start: the usual encoder
// delay of libopus at 48 kHz.
const preSkip = 312

// silenceFrame is 20 ms of Opus silence (CELT, mono), the frame WebRTC
// senders use themselves when there is nothing to send.
var silenceFrame = []byte{0xf8, 0xff, 0xfe}

const silenceDuration = 20 * time.Millisecond

func newOggOpus(w io.Writer, serial uint32) (*oggOpus, error) {
	o := &oggOpus{w: w, serial: serial}
	head := make([]byte, 19)
	copy(head, "OpusHead")
	head[8] = 1 // version
	head[9] = 1 // channels: a microphone; stereo packets are mixed down by the player
	binary.LittleEndian.PutUint16(head[10:], preSkip)
	binary.LittleEndian.PutUint32(head[12:], 48000) // the rate of the original input
	// output gain 0, channel mapping family 0
	if err := o.page(head, 0, 0x02); err != nil { // beginning of stream
		return nil, err
	}
	vendor := "purpleume-examples audio-recording"
	tags := make([]byte, 0, 16+len(vendor))
	tags = append(tags, "OpusTags"...)
	tags = binary.LittleEndian.AppendUint32(tags, uint32(len(vendor)))
	tags = append(tags, vendor...)
	tags = binary.LittleEndian.AppendUint32(tags, 0) // no comments
	if err := o.page(tags, 0, 0); err != nil {
		return nil, err
	}
	return o, nil
}

// write adds one Opus packet that lasts d.
func (o *oggOpus) write(packet []byte, d time.Duration) error {
	if o.closed {
		return errors.New("ogg: write after close")
	}
	if err := o.flush(0); err != nil {
		return err
	}
	o.pending, o.pendDur = append([]byte(nil), packet...), d
	return nil
}

// flush writes the held-back packet, with the given header flags.
func (o *oggOpus) flush(flags byte) error {
	if o.pending == nil {
		return nil
	}
	o.granule += uint64(o.pendDur * 48000 / time.Second)
	err := o.page(o.pending, o.granule, flags)
	o.pending = nil
	return err
}

// close writes the last packet with the end-of-stream flag.
func (o *oggOpus) close() error {
	if o.closed {
		return nil
	}
	o.closed = true
	return o.flush(0x04)
}

// duration is how much audio has been given to write.
func (o *oggOpus) duration() time.Duration {
	d := time.Duration(o.granule) * time.Second / 48000
	if o.pending != nil {
		d += o.pendDur
	}
	return d
}

func (o *oggOpus) page(packet []byte, granule uint64, flags byte) error {
	// Lacing: 255 for every full 255 bytes, then the rest (0 when the packet
	// is a multiple of 255). An Opus packet is far below 255 segments.
	var lacing []byte
	n := len(packet)
	for n >= 255 {
		lacing = append(lacing, 255)
		n -= 255
	}
	lacing = append(lacing, byte(n))
	h := make([]byte, 27, 27+len(lacing)+len(packet))
	copy(h, "OggS")
	h[5] = flags
	binary.LittleEndian.PutUint64(h[6:], granule)
	binary.LittleEndian.PutUint32(h[14:], o.serial)
	binary.LittleEndian.PutUint32(h[18:], o.seq)
	h[26] = byte(len(lacing))
	h = append(h, lacing...)
	h = append(h, packet...)
	binary.LittleEndian.PutUint32(h[22:], oggCRC(h))
	o.seq++
	_, err := o.w.Write(h)
	return err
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
	return t
}()

// oggCRC is the CRC-32 of Ogg (polynomial 0x04c11db7, not reflected), over a
// page whose checksum field is zero.
func oggCRC(b []byte) uint32 {
	var c uint32
	for _, x := range b {
		c = c<<8 ^ crcTable[byte(c>>24)^x]
	}
	return c
}
