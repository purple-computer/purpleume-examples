#!/usr/bin/env bash
# Runs on the Raspberry Pi: asks the server for a token with this Pi's device
# key, then streams the camera module into the Pi's room over WHIP.
#
#   rpicam-vid reads the camera and writes raw frames (YUV 4:2:0) to a pipe
#   ffmpeg     encodes them as H.264 constrained baseline and sends them with
#              its whip muxer
#
# When either stops (network gone, camera error, the stream removed), the
# script ends and systemd starts it again with a fresh token (pi-camera.service).
#
#   SERVER_URL=https://cams.example.com DEVICE_KEY=... ./pi-camera.sh
#   TEST_PATTERN=1 ...                  a test picture instead of the camera
set -euo pipefail

: "${SERVER_URL:?set SERVER_URL, the address of your server}"
: "${DEVICE_KEY:?set DEVICE_KEY, the key of this Pi in DEVICE_KEYS on the server}"
WHIP_URL=${WHIP_URL:-https://global.rtc.purpleume.com/whip}
FFMPEG=${FFMPEG:-ffmpeg} # 8.1 or later, built with the whip muxer
WIDTH=${WIDTH:-1280}
HEIGHT=${HEIGHT:-720}
FPS=${FPS:-30}
BITRATE=${BITRATE:-1500000} # bits per second; the room's camera limit at 720p is 2 Mbit/s

# camera writes raw frames to stdout: yuv420p, WIDTHxHEIGHT, FPS frames a second.
camera() {
  if [ "${TEST_PATTERN:-0}" = 1 ]; then
    "$FFMPEG" -hide_banner -loglevel error -re -f lavfi -i "testsrc2=size=${WIDTH}x${HEIGHT}:rate=${FPS}" \
      -pix_fmt yuv420p -f rawvideo -
  else
    rpicam-vid --timeout 0 --nopreview --width "$WIDTH" --height "$HEIGHT" --framerate "$FPS" \
      --codec yuv420 --flush --output -
  fi
}

# purpleume:excerpt start
# The token is the stream key: it names the room and the identity, and
# allows publishing the camera only.
token=$(curl -fsS --max-time 10 -X POST -H "Authorization: Bearer ${DEVICE_KEY}" "${SERVER_URL%/}/api/device-token")

# The encoder settings of the WHIP docs: constrained baseline without
# B-frames, a keyframe every second, constant bitrate. -pkt_size 1200 keeps
# packets within what the media servers forward; -ts_buffer_size keeps a
# keyframe from filling the UDP send buffer ("UDP send blocked").
camera | "$FFMPEG" -hide_banner -nostdin -loglevel warning \
  -f rawvideo -pix_fmt yuv420p -video_size "${WIDTH}x${HEIGHT}" -framerate "$FPS" -i - \
  -c:v libx264 -profile:v baseline -preset ultrafast -tune zerolatency \
  -bf 0 -g "$FPS" -keyint_min "$FPS" -sc_threshold 0 \
  -b:v "$BITRATE" -maxrate "$BITRATE" -bufsize "$BITRATE" \
  -f whip -pkt_size 1200 -ts_buffer_size 1048576 \
  -authorization "$token" "$WHIP_URL"
# purpleume:excerpt end
