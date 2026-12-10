package main

import (
	"fmt"
	"strconv"
	"strings"
)

// video describes the camera and the encoder.
type video struct {
	Source   string // csi (nvarguscamerasrc), usb (v4l2src) or test (videotestsrc)
	Device   string // the USB camera, /dev/video0
	SensorID int    // the CSI camera, 0 or 1
	Width    int
	Height   int
	FPS      int
	Bitrate  int    // bits per second
	Encoder  string // nvv4l2h264enc (the Jetson's hardware encoder) or x264enc
}

func (v video) check() error {
	switch {
	case v.Source != "csi" && v.Source != "usb" && v.Source != "test":
		return fmt.Errorf("SOURCE must be csi, usb or test, not %q", v.Source)
	case v.Encoder != "nvv4l2h264enc" && v.Encoder != "x264enc":
		return fmt.Errorf("ENCODER must be nvv4l2h264enc or x264enc, not %q", v.Encoder)
	case v.Width < 160 || v.Height < 90 || v.Width%2 != 0 || v.Height%2 != 0:
		return fmt.Errorf("WIDTH and HEIGHT must be even, at least 160x90")
	case v.FPS < 1 || v.FPS > 60:
		return fmt.Errorf("FPS must be 1 to 60")
	case v.Bitrate < 100_000:
		return fmt.Errorf("BITRATE is in bits per second: at least 100000")
	}
	return nil
}

// gstArgs is the GStreamer pipeline for gst-launch-1.0 -q: the camera,
// H.264 constrained baseline without B-frames and with a keyframe every
// second (what WebRTC receivers decode), cut into access units and written
// to stdout.
func gstArgs(v video) []string {
	size := fmt.Sprintf("width=%d,height=%d,framerate=%d/1", v.Width, v.Height, v.FPS)
	hw := v.Encoder == "nvv4l2h264enc"
	var src string
	switch v.Source {
	case "csi":
		// The Argus camera delivers frames in NVMM (GPU) memory.
		src = fmt.Sprintf("nvarguscamerasrc sensor-id=%d ! video/x-raw(memory:NVMM),%s,format=NV12", v.SensorID, size)
		if !hw {
			src += " ! nvvidconv ! video/x-raw,format=I420"
		}
	case "usb":
		src = fmt.Sprintf("v4l2src device=%s ! video/x-raw,%s", v.Device, size)
		if hw {
			src += " ! nvvidconv ! video/x-raw(memory:NVMM),format=NV12"
		} else {
			src += " ! videoconvert ! video/x-raw,format=I420"
		}
	case "test":
		src = fmt.Sprintf("videotestsrc is-live=true pattern=ball ! video/x-raw,%s,format=I420", size)
		if hw {
			src += " ! nvvidconv ! video/x-raw(memory:NVMM),format=NV12"
		}
	}
	var enc string
	if hw {
		// profile=0 is baseline; control-rate=1 constant bitrate; an IDR
		// frame with SPS and PPS every FPS frames.
		enc = fmt.Sprintf("nvv4l2h264enc profile=0 control-rate=1 bitrate=%d iframeinterval=%d idrinterval=%d insert-sps-pps=true maxperf-enable=true",
			v.Bitrate, v.FPS, v.FPS)
	} else {
		enc = fmt.Sprintf("x264enc tune=zerolatency speed-preset=ultrafast bframes=0 key-int-max=%d bitrate=%d ! video/x-h264,profile=constrained-baseline",
			v.FPS, v.Bitrate/1000)
	}
	pipeline := src + " ! " + enc +
		" ! h264parse config-interval=-1 ! video/x-h264,stream-format=byte-stream,alignment=au ! fdsink fd=1 sync=false"
	return append([]string{"-q"}, strings.Fields(pipeline)...)
}

func atoiOr(s string, fallback int) int {
	if n, err := strconv.Atoi(s); err == nil {
		return n
	}
	return fallback
}
