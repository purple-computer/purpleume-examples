package main

import (
	"errors"
	"io"

	"github.com/pion/webrtc/v4/pkg/media/h264reader"
)

// frameReader cuts an H.264 Annex B byte stream (what GStreamer writes to
// fdsink) into access units: one complete picture, with the SPS and PPS that
// come before a keyframe, which is what rtc.LocalTrack.WriteSample takes.
type frameReader struct {
	nals    *h264reader.H264Reader
	pending [][]byte
	hasVCL  bool // pending holds a slice of a picture
	done    bool
}

func newFrameReader(r io.Reader) (*frameReader, error) {
	nals, err := h264reader.NewReader(r)
	if err != nil {
		return nil, err
	}
	return &frameReader{nals: nals}, nil
}

// startsPicture reports whether a NAL unit begins a new access unit when a
// picture is already pending (H.264 section 7.4.1.2.3): an access unit
// delimiter, SPS, PPS or SEI, or a slice whose first_mb_in_slice is 0 (the
// first bit after the header is 1 when that Exp-Golomb value is 0).
func startsPicture(t h264reader.NalUnitType, data []byte) bool {
	switch t {
	case h264reader.NalUnitTypeAUD, h264reader.NalUnitTypeSPS, h264reader.NalUnitTypePPS, h264reader.NalUnitTypeSEI:
		return true
	case h264reader.NalUnitTypeCodedSliceNonIdr, h264reader.NalUnitTypeCodedSliceIdr:
		return len(data) > 1 && data[1]&0x80 != 0
	}
	return false
}

// Next returns the next picture in Annex B format, or io.EOF.
func (f *frameReader) Next() ([]byte, error) {
	for !f.done {
		nal, err := f.nals.NextNAL()
		if err != nil {
			if !errors.Is(err, io.EOF) {
				return nil, err
			}
			f.done = true
			break
		}
		vcl := nal.UnitType == h264reader.NalUnitTypeCodedSliceNonIdr || nal.UnitType == h264reader.NalUnitTypeCodedSliceIdr
		var frame []byte
		if f.hasVCL && startsPicture(nal.UnitType, nal.Data) {
			frame = f.flush()
		}
		if nal.UnitType != h264reader.NalUnitTypeAUD { // receivers do not need delimiters
			f.pending = append(f.pending, nal.Data)
			f.hasVCL = f.hasVCL || vcl
		}
		if frame != nil {
			return frame, nil
		}
	}
	if f.hasVCL {
		return f.flush(), nil
	}
	return nil, io.EOF
}

func (f *frameReader) flush() []byte {
	n := 0
	for _, p := range f.pending {
		n += 4 + len(p)
	}
	out := make([]byte, 0, n)
	for _, p := range f.pending {
		out = append(out, 0, 0, 0, 1)
		out = append(out, p...)
	}
	f.pending, f.hasVCL = nil, false
	return out
}
