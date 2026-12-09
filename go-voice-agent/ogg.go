package main

import (
	"bytes"
	"encoding/binary"
	"errors"
	"time"
)

// The agent never decodes audio: what it hears goes to speech to text as an
// Ogg Opus file of the packets as they came from the room, and the speech
// it gets back as Ogg Opus is split into packets for the room (RFC 7845).

// oggFile wraps Opus packets in an Ogg Opus file. One packet goes on one page.
func oggFile(packets [][]byte, serial uint32) []byte {
	var out bytes.Buffer
	var seq uint32
	page := func(packet []byte, granule uint64, flags byte) {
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
		binary.LittleEndian.PutUint32(h[14:], serial)
		binary.LittleEndian.PutUint32(h[18:], seq)
		h[26] = byte(len(lacing))
		h = append(h, lacing...)
		h = append(h, packet...)
		binary.LittleEndian.PutUint32(h[22:], oggCRC(h))
		seq++
		out.Write(h)
	}
	head := make([]byte, 19)
	copy(head, "OpusHead")
	head[8] = 1                                     // version
	head[9] = 1                                     // channels
	binary.LittleEndian.PutUint16(head[10:], 312)   // pre-skip: the usual encoder delay
	binary.LittleEndian.PutUint32(head[12:], 48000) // input rate
	page(head, 0, 0x02)                             // beginning of stream
	tags := []byte("OpusTags")
	tags = binary.LittleEndian.AppendUint32(tags, 14)
	tags = append(tags, "go-voice-agent"...)
	tags = binary.LittleEndian.AppendUint32(tags, 0)
	page(tags, 0, 0)
	var granule uint64
	for i, p := range packets {
		granule += uint64(opusDuration(p) * 48000 / time.Second)
		flags := byte(0)
		if i == len(packets)-1 {
			flags = 0x04 // end of stream
		}
		page(p, granule, flags)
	}
	return out.Bytes()
}

// oggPackets returns the Opus packets of an Ogg Opus file, without the two
// header packets. Packets may span pages.
func oggPackets(b []byte) ([][]byte, error) {
	var packets [][]byte
	var partial []byte
	for len(b) > 0 {
		if len(b) < 27 || string(b[:4]) != "OggS" {
			return nil, errors.New("ogg: not an Ogg page")
		}
		nseg := int(b[26])
		if len(b) < 27+nseg {
			return nil, errors.New("ogg: truncated page")
		}
		lacing := b[27 : 27+nseg]
		body := b[27+nseg:]
		size := 0
		for _, l := range lacing {
			size += int(l)
		}
		if len(body) < size {
			return nil, errors.New("ogg: truncated page")
		}
		for _, l := range lacing {
			partial = append(partial, body[:l]...)
			body = body[l:]
			if l < 255 { // a packet ends here
				packets = append(packets, partial)
				partial = nil
			}
		}
		b = b[27+nseg+size:]
	}
	if len(packets) < 2 || !bytes.HasPrefix(packets[0], []byte("OpusHead")) {
		return nil, errors.New("ogg: not Ogg Opus")
	}
	return packets[2:], nil // after OpusHead and OpusTags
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

// oggCRC is the CRC-32 of Ogg over a page whose checksum field is zero.
func oggCRC(b []byte) uint32 {
	var c uint32
	for _, x := range b {
		c = c<<8 ^ crcTable[byte(c>>24)^x]
	}
	return c
}
