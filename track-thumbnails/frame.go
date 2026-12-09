package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"os/exec"
	"strconv"

	"github.com/purple-computer/purpleume-go-sdk/rtc"
)

// decoder turns one keyframe into a JPEG. The tests put a fake in its place.
type decoder func(ctx context.Context, codec rtc.Codec, frame []byte) ([]byte, error)

// ffmpegDecoder decodes with an ffmpeg process per thumbnail: the keyframe
// goes in on standard input, a JPEG of the given width comes out.
func ffmpegDecoder(program string, width int) decoder {
	return func(ctx context.Context, codec rtc.Codec, frame []byte) ([]byte, error) {
		input, format, err := container(codec, frame)
		if err != nil {
			return nil, err
		}
		cmd := exec.CommandContext(ctx, program, ffmpegArgs(format, width)...)
		cmd.Stdin = bytes.NewReader(input)
		var out, stderr bytes.Buffer
		cmd.Stdout, cmd.Stderr = &out, &stderr
		if err := cmd.Run(); err != nil {
			return nil, fmt.Errorf("ffmpeg: %v: %s", err, bytes.TrimSpace(stderr.Bytes()))
		}
		if !bytes.HasPrefix(out.Bytes(), []byte{0xff, 0xd8}) {
			return nil, errors.New("ffmpeg wrote no JPEG")
		}
		return out.Bytes(), nil
	}
}

// ffmpegArgs: read one frame, scale it to width (the height keeps the
// picture's proportions, rounded to an even number), write one JPEG.
func ffmpegArgs(format string, width int) []string {
	return []string{
		"-hide_banner", "-loglevel", "error",
		"-f", format, "-i", "pipe:0",
		"-frames:v", "1",
		"-vf", "scale=" + strconv.Itoa(width) + ":-2",
		"-q:v", "5",
		"-f", "image2", "-c:v", "mjpeg", "pipe:1",
	}
}

// container wraps a keyframe in something ffmpeg reads from a pipe: VP8 in
// IVF, H.264 as it is (Annex B, with start codes).
func container(codec rtc.Codec, frame []byte) ([]byte, string, error) {
	switch codec {
	case rtc.CodecVP8:
		return ivf(frame), "ivf", nil
	case rtc.CodecH264:
		return frame, "h264", nil
	default:
		return nil, "", fmt.Errorf("codec %q is not decoded here", codec)
	}
}

// ivf is an IVF file with one VP8 frame. The size in the file header comes
// from the keyframe itself (bytes 6 to 9 of a VP8 keyframe).
func ivf(frame []byte) []byte {
	var w, h uint16
	if len(frame) >= 10 && frame[3] == 0x9d && frame[4] == 0x01 && frame[5] == 0x2a {
		w = binary.LittleEndian.Uint16(frame[6:]) & 0x3fff
		h = binary.LittleEndian.Uint16(frame[8:]) & 0x3fff
	}
	b := make([]byte, 32, 32+12+len(frame))
	copy(b, "DKIF")
	binary.LittleEndian.PutUint16(b[6:], 32) // header length
	copy(b[8:], "VP80")
	binary.LittleEndian.PutUint16(b[12:], w)
	binary.LittleEndian.PutUint16(b[14:], h)
	binary.LittleEndian.PutUint32(b[16:], 30) // time base 1/30
	binary.LittleEndian.PutUint32(b[20:], 1)
	binary.LittleEndian.PutUint32(b[24:], 1) // one frame
	b = binary.LittleEndian.AppendUint32(b, uint32(len(frame)))
	b = binary.LittleEndian.AppendUint64(b, 0) // timestamp
	return append(b, frame...)
}

// paramSets remembers the last H.264 SPS and PPS, for a keyframe that comes
// without them: a decoder cannot start without both.
type paramSets struct{ sps, pps []byte }

// complete returns the keyframe with SPS and PPS in front when it lacks them.
func (p *paramSets) complete(frame []byte) []byte {
	var hasSPS, hasPPS bool
	for _, nal := range nalUnits(frame) {
		switch nal[0] & 0x1f {
		case 7:
			p.sps, hasSPS = append([]byte(nil), nal...), true
		case 8:
			p.pps, hasPPS = append([]byte(nil), nal...), true
		}
	}
	if (hasSPS && hasPPS) || p.sps == nil || p.pps == nil {
		return frame
	}
	start := []byte{0, 0, 0, 1}
	out := make([]byte, 0, len(frame)+len(p.sps)+len(p.pps)+8)
	out = append(append(append(out, start...), p.sps...), start...)
	out = append(append(out, p.pps...), frame...)
	return out
}

// nalUnits splits Annex B into NAL units, without their start codes.
func nalUnits(b []byte) [][]byte {
	var units [][]byte
	start := -1
	for i := 0; i+2 < len(b); i++ {
		if b[i] == 0 && b[i+1] == 0 && b[i+2] == 1 {
			if start >= 0 {
				units = append(units, bytes.TrimRight(b[start:i], "\x00"))
			}
			start = i + 3
			i += 2
		}
	}
	if start >= 0 && start < len(b) {
		units = append(units, b[start:])
	}
	out := units[:0]
	for _, u := range units {
		if len(u) > 0 {
			out = append(out, u)
		}
	}
	return out
}
