package main

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"math"
	"time"

	"github.com/purple-computer/purpleume-go-sdk/rtc"
)

// mkvWriter writes Matroska that can be read while it grows: the segment and
// its clusters have no stated size, so a file is usable up to its last frame
// even when the program was killed. It keeps the media as it was received;
// nothing is encoded again.
type mkvWriter struct {
	w       io.Writer
	cluster time.Duration // timestamp of the open cluster, -1 without one
	tracks  []mkvTrack
}

type mkvTrack struct {
	codec         rtc.Codec
	width, height int
	private       []byte
}

const maxCluster = 5 * time.Second

func element(id uint32, data ...[]byte) []byte {
	body := bytes.Join(data, nil)
	out := elementID(id)
	out = binary.BigEndian.AppendUint64(out, 1<<56|uint64(len(body)))
	return append(out, body...)
}

// openElement starts an element that goes on until the next of its kind.
func openElement(id uint32) []byte {
	return append(elementID(id), 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff)
}

func elementID(id uint32) []byte {
	return bytes.TrimLeft(binary.BigEndian.AppendUint32(nil, id), "\x00")
}

func number(id uint32, v uint64) []byte {
	return element(id, binary.BigEndian.AppendUint64(nil, v))
}

func text(id uint32, s string) []byte { return element(id, []byte(s)) }

func newMKV(w io.Writer, tracks ...mkvTrack) (*mkvWriter, error) {
	m := &mkvWriter{w: w, cluster: -1, tracks: tracks}
	var entries [][]byte
	for i, t := range tracks {
		n := uint64(i + 1)
		e := [][]byte{number(0xD7, n), number(0x73C5, n), number(0x9C, 0)}
		switch t.codec {
		case rtc.CodecOpus:
			head := append([]byte("OpusHead\x01\x02\x00\x00"), 0x80, 0xbb, 0, 0, 0, 0, 0) // 48 kHz
			e = append(e, number(0x83, 2), text(0x86, "A_OPUS"), element(0x63A2, head),
				number(0x56BB, uint64(80*time.Millisecond)),
				element(0xE1, element(0xB5, binary.BigEndian.AppendUint64(nil, math.Float64bits(48000))), number(0x9F, 2)))
		case rtc.CodecVP8:
			e = append(e, number(0x83, 1), text(0x86, "V_VP8"),
				element(0xE0, number(0xB0, uint64(t.width)), number(0xBA, uint64(t.height))))
		case rtc.CodecH264:
			e = append(e, number(0x83, 1), text(0x86, "V_MPEG4/ISO/AVC"), element(0x63A2, t.private),
				element(0xE0, number(0xB0, uint64(t.width)), number(0xBA, uint64(t.height))))
		default:
			return nil, fmt.Errorf("no Matroska mapping for the codec %q", t.codec)
		}
		entries = append(entries, element(0xAE, e...))
	}
	_, err := w.Write(bytes.Join([][]byte{
		element(0x1A45DFA3, number(0x4286, 1), number(0x42F7, 1), number(0x42F2, 4), number(0x42F3, 8),
			text(0x4282, "matroska"), number(0x4287, 4), number(0x4285, 2)),
		openElement(0x18538067),
		element(0x1549A966, number(0x2AD7B1, uint64(time.Millisecond)), text(0x4D80, "purpleume"), text(0x5741, "purpleume")),
		element(0x1654AE6B, entries...),
	}, nil))
	return m, err
}

// write adds a sample of the track with that index.
func (m *mkvWriter) write(track int, at time.Duration, s *rtc.Sample) error {
	if m.cluster < 0 || (at-m.cluster).Abs() > maxCluster || (s.Keyframe && m.tracks[track].codec != rtc.CodecOpus) {
		m.cluster = max(at, 0)
		if _, err := m.w.Write(append(openElement(0x1F43B675), number(0xE7, uint64(m.cluster.Milliseconds()))...)); err != nil {
			return err
		}
	}
	data := s.Data
	if m.tracks[track].codec == rtc.CodecH264 {
		data = withLengths(data)
	}
	head := []byte{0x80 | byte(track+1), 0, 0, 0}
	binary.BigEndian.PutUint16(head[1:], uint16(int16((at - m.cluster).Milliseconds())))
	if s.Keyframe {
		head[3] = 0x80
	}
	_, err := m.w.Write(element(0xA3, head, data))
	return err
}

// describe reads what a container has to say about the video from a keyframe.
func describe(codec rtc.Codec, key []byte) (mkvTrack, error) {
	t := mkvTrack{codec: codec}
	if codec == rtc.CodecVP8 {
		if len(key) < 10 {
			return t, errors.New("the keyframe is too short")
		}
		t.width = int(binary.LittleEndian.Uint16(key[6:]) & 0x3fff)
		t.height = int(binary.LittleEndian.Uint16(key[8:]) & 0x3fff)
		return t, nil
	}
	var sps, pps []byte
	for _, n := range nalUnits(key) {
		switch n[0] & 0x1f {
		case 7:
			sps = n
		case 8:
			pps = n
		}
	}
	if len(sps) < 4 || pps == nil {
		return t, errors.New("the keyframe has no parameter sets")
	}
	t.width, t.height = spsSize(sps)
	t.private = append([]byte{1, sps[1], sps[2], sps[3], 0xff, 0xe1}, lengthPrefixed(sps)...)
	t.private = append(append(t.private, 1), lengthPrefixed(pps)...)
	return t, nil
}

func lengthPrefixed(b []byte) []byte {
	return append(binary.BigEndian.AppendUint16(nil, uint16(len(b))), b...)
}

// nalUnits splits an Annex B access unit.
func nalUnits(b []byte) (out [][]byte) {
	start := -1
	for i := 0; i+2 < len(b); i++ {
		if b[i] != 0 || b[i+1] != 0 || b[i+2] != 1 {
			continue
		}
		if start >= 0 {
			out = append(out, bytes.TrimRight(b[start:i], "\x00"))
		}
		start = i + 3
		i += 2
	}
	if start >= 0 && start < len(b) {
		out = append(out, b[start:])
	}
	return out
}

// withLengths is the format of H.264 in Matroska and MP4.
func withLengths(b []byte) []byte {
	var out []byte
	for _, n := range nalUnits(b) {
		out = append(binary.BigEndian.AppendUint32(out, uint32(len(n))), n...)
	}
	return out
}

// spsSize reads the frame size of the H.264 profiles that browsers and phones
// send (baseline, main and high, 4:2:0, frames only).
func spsSize(sps []byte) (width, height int) {
	raw := bytes.ReplaceAll(sps, []byte{0, 0, 3}, []byte{0, 0})
	pos := 32 // header, profile, constraints, level
	bit := func() uint {
		if pos/8 >= len(raw) {
			pos++
			return 0
		}
		v := uint(raw[pos/8]>>(7-pos%8)) & 1
		pos++
		return v
	}
	ue := func() int { // Exp-Golomb
		zeros := 0
		for bit() == 0 && zeros < 31 && pos/8 < len(raw) {
			zeros++
		}
		v := uint(1)
		for range zeros {
			v = v<<1 | bit()
		}
		return int(v) - 1
	}
	ue() // id
	if raw[1] >= 100 {
		ue()  // chroma format: 4:2:0
		ue()  // luma depth
		ue()  // chroma depth
		bit() // transform bypass
		bit() // scaling matrix: none
	}
	ue() // frame number
	switch ue() {
	case 0:
		ue()
	case 1:
		bit()
		ue()
		ue()
		for range ue() {
			ue()
		}
	}
	ue()  // reference frames
	bit() // gaps
	width, height = (ue()+1)*16, (ue()+1)*16
	if bit() == 0 {
		height *= 2
		bit()
	}
	bit()
	if bit() == 1 {
		width -= 2 * (ue() + ue())
		height -= 2 * (ue() + ue())
	}
	return width, height
}

// timeline gives the samples of a track their time since the beginning of the
// recording. Between samples the publisher's clock counts, which is even. Ours
// keeps it in place, so that sound and picture stay together: a sample cannot
// arrive before its time, and the quickest one in 5 seconds is about on time.
type timeline struct {
	started bool
	rtp     uint32
	at      time.Duration
	late    time.Duration // of the quickest sample since the last check
	checked time.Duration
}

func (l *timeline) next(s *rtc.Sample, codec rtc.Codec, now time.Duration) time.Duration {
	at := l.at + time.Duration(int64(int32(s.Timestamp-l.rtp))*int64(time.Second)/int64(codec.ClockRate()))
	if !l.started || at > now || now-at > 5*time.Second {
		at = now
		l.late, l.checked = time.Hour, now
	}
	l.late = min(l.late, now-at)
	if now-l.checked > 5*time.Second {
		if l.late > 40*time.Millisecond {
			at += l.late
		}
		l.late, l.checked = time.Hour, now
	}
	l.started, l.rtp, l.at = true, s.Timestamp, at
	return at
}
