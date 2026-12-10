#!/usr/bin/env bash
# Runs on the Raspberry Pi in the nursery: asks the server for a token with
# the Pi's device key, then streams the camera and the microphone into the
# nursery's room over WHIP.
#
#   rpicam-vid reads the camera and writes raw frames (YUV 4:2:0) to a pipe
#   ffmpeg     reads them and the USB microphone (ALSA), encodes H.264
#              constrained baseline and Opus, and sends both with its whip muxer
#
# When it stops (network gone, camera error, the stream removed), systemd
# starts it again with a fresh token (nursery.service).
#
#   SERVER_URL=https://monitor.example.com DEVICE_KEY=... ./nursery.sh
#   TEST_PATTERN=1 ...   a test picture and a tone that comes and goes, instead of camera and microphone
set -euo pipefail

: "${SERVER_URL:?set SERVER_URL, the address of your server}"
: "${DEVICE_KEY:?set DEVICE_KEY, the same as DEVICE_KEY on the server}"
WHIP_URL=${WHIP_URL:-https://global.rtc.purpleume.com/whip}
FFMPEG=${FFMPEG:-ffmpeg} # 8.1 or later, built with the whip muxer
MIC=${MIC:-default}      # ALSA device of the microphone; list them with: arecord -L
WIDTH=${WIDTH:-1280}
HEIGHT=${HEIGHT:-720}
FPS=${FPS:-15}           # a sleeping baby moves little: 15 fps halves the upload of 30
BITRATE=${BITRATE:-800000}

# camera writes raw frames to stdout: yuv420p, WIDTHxHEIGHT, FPS frames a second.
camera() {
  if [ "${TEST_PATTERN:-0}" = 1 ]; then
    "$FFMPEG" -hide_banner -loglevel error -re -f lavfi -i "testsrc2=size=${WIDTH}x${HEIGHT}:rate=${FPS}" \
      -pix_fmt yuv420p -f rawvideo -
  else
    # A NoIR camera module with infrared lights sees in the dark.
    rpicam-vid --timeout 0 --nopreview --width "$WIDTH" --height "$HEIGHT" --framerate "$FPS" \
      --codec yuv420 --flush --output -
  fi
}

if [ "${TEST_PATTERN:-0}" = 1 ]; then
  # 4 seconds of a 440 Hz tone every 10 seconds, to try the parents' sound alarm.
  microphone=(-re -f lavfi -i "aevalsrc=0.3*sin(2*PI*440*t)*gt(mod(t\,10)\,6):s=48000")
else
  microphone=(-f alsa -thread_queue_size 1024 -i "$MIC")
fi

# purpleume:excerpt start
# The token is the stream key: it names the nursery's room and allows the
# camera and the microphone, nothing else.
token=$(curl -fsS --max-time 10 -X POST -H "Authorization: Bearer ${DEVICE_KEY}" "${SERVER_URL%/}/api/device-token")

# Video as the WHIP docs ask: constrained baseline, no B-frames, a keyframe
# every second, constant bitrate. Audio: Opus at 48 kHz, the only audio codec
# of the platform. -pkt_size 1200 keeps packets within what the media servers
# forward; -ts_buffer_size keeps a keyframe from filling the UDP send buffer.
camera | "$FFMPEG" -hide_banner -nostdin -loglevel warning \
  -f rawvideo -pix_fmt yuv420p -video_size "${WIDTH}x${HEIGHT}" -framerate "$FPS" -thread_queue_size 64 -i - \
  "${microphone[@]}" \
  -map 0:v:0 -map 1:a:0 \
  -c:v libx264 -profile:v baseline -preset ultrafast -tune zerolatency \
  -bf 0 -g "$FPS" -keyint_min "$FPS" -sc_threshold 0 \
  -b:v "$BITRATE" -maxrate "$BITRATE" -bufsize "$BITRATE" \
  -c:a libopus -b:a 48k -ar 48000 -ac 2 \
  -f whip -pkt_size 1200 -ts_buffer_size 1048576 \
  -authorization "$token" "$WHIP_URL"
# purpleume:excerpt end
