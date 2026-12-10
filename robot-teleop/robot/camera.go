package main

import (
	"bufio"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"strconv"
	"strings"
)

// cameraConfig says where the picture comes from and how it is encoded.
type cameraConfig struct {
	device  string // "test" for a test pattern, or a V4L2 device such as /dev/video0
	size    string // WIDTHxHEIGHT
	fps     int
	bitrate string // for example 800k
}

func (c cameraConfig) check() error {
	w, h, ok := strings.Cut(c.size, "x")
	if _, err := strconv.Atoi(w); !ok || err != nil {
		return errors.New("-size is WIDTHxHEIGHT, for example 640x480")
	}
	if _, err := strconv.Atoi(h); err != nil {
		return errors.New("-size is WIDTHxHEIGHT, for example 640x480")
	}
	if c.fps < 1 || c.fps > 60 {
		return errors.New("-fps is 1 to 60")
	}
	return nil
}

// ffmpegArgs are the arguments of ffmpeg that capture the camera, or draw a
// test pattern, and write VP8 frames in an IVF stream to stdout. A keyframe
// every second lets an operator who joins see the picture within a second.
func ffmpegArgs(c cameraConfig) []string {
	args := []string{"-hide_banner", "-loglevel", "error", "-nostdin"}
	if c.device == "test" {
		args = append(args, "-re", "-f", "lavfi", "-i", fmt.Sprintf("testsrc2=size=%s:rate=%d", c.size, c.fps))
	} else {
		args = append(args, "-f", "v4l2", "-framerate", strconv.Itoa(c.fps), "-video_size", c.size, "-i", c.device)
	}
	return append(args,
		"-an", "-pix_fmt", "yuv420p",
		"-c:v", "libvpx", "-deadline", "realtime", "-cpu-used", "8", "-lag-in-frames", "0", "-error-resilient", "1",
		"-b:v", c.bitrate, "-maxrate", c.bitrate, "-bufsize", c.bitrate,
		"-g", strconv.Itoa(c.fps), "-keyint_min", strconv.Itoa(c.fps),
		"-f", "ivf", "pipe:1",
	)
}

// ivfReader reads the frames of an IVF stream (a 32-byte file header, then a
// 12-byte header before each frame).
type ivfReader struct {
	r      *bufio.Reader
	fourcc string
}

func newIVFReader(r io.Reader) (*ivfReader, error) {
	br := bufio.NewReaderSize(r, 1<<16)
	head := make([]byte, 32)
	if _, err := io.ReadFull(br, head); err != nil {
		return nil, fmt.Errorf("IVF header: %w", err)
	}
	if string(head[:4]) != "DKIF" {
		return nil, errors.New("not an IVF stream")
	}
	if n := binary.LittleEndian.Uint16(head[6:8]); n > 32 {
		if _, err := br.Discard(int(n) - 32); err != nil {
			return nil, err
		}
	}
	return &ivfReader{r: br, fourcc: string(head[8:12])}, nil
}

// next returns the next frame. io.EOF at the end of the stream.
func (v *ivfReader) next() ([]byte, error) {
	head := make([]byte, 12)
	if _, err := io.ReadFull(v.r, head); err != nil {
		return nil, err
	}
	size := binary.LittleEndian.Uint32(head[:4])
	if size == 0 || size > 4<<20 {
		return nil, fmt.Errorf("IVF frame of %d bytes", size)
	}
	frame := make([]byte, size)
	if _, err := io.ReadFull(v.r, frame); err != nil {
		return nil, err
	}
	return frame, nil
}
