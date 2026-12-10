// Runs on the Linux computer the USB webcam is plugged into: asks the token
// server for this camera's token, then has FFmpeg capture the webcam (v4l2)
// and its microphone (ALSA), encode them for WebRTC viewers and publish them
// into the room over WHIP.
//
//   SERVER_URL=https://webcams.example.com CAMERA=front-desk CAMERA_KEY=... node webcam.mjs
import { spawn as nodeSpawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const AUDIO_INPUTS = ['alsa', 'pulse', 'test', 'none'];

/**
 * FFmpeg's video input, asked for at the room's size and frame rate.
 * - v4l2: `VIDEO_DEVICE` (/dev/video0). `INPUT_FORMAT` mjpeg (most USB
 *   webcams give 720p30 only as MJPEG) or yuyv422 (raw, often 10 fps or less
 *   at 720p over USB 2). `-ts mono2abs` puts the frames on the wall clock,
 *   the clock of the ALSA input, so picture and sound stay together.
 * - test: a test picture, for a computer without a webcam.
 */
export function videoInput({ video, device, format, width, height, fps }) {
  if (video === 'test') return ['-re', '-f', 'lavfi', '-i', `testsrc2=size=${width}x${height}:rate=${fps}`];
  if (video !== 'v4l2') throw new Error(`VIDEO must be v4l2 or test, not ${video}`);
  if (!['mjpeg', 'yuyv422'].includes(format)) throw new Error(`INPUT_FORMAT must be mjpeg or yuyv422, not ${format}`);
  return [
    '-f', 'v4l2', '-thread_queue_size', '512', '-ts', 'mono2abs',
    '-input_format', format, '-video_size', `${width}x${height}`, '-framerate', String(fps),
    '-i', device || '/dev/video0',
  ];
}

/**
 * FFmpeg's audio input, or none.
 * - alsa: `AUDIO_DEVICE` such as hw:1 or plughw:CARD=C920 (`arecord -l` lists them).
 * - pulse: the default PulseAudio or PipeWire source, under a desktop session.
 * - test: a 440 Hz tone.
 */
export function audioInput({ audio, device }) {
  switch (audio) {
    case 'alsa':
      return ['-f', 'alsa', '-thread_queue_size', '1024', '-i', device || 'default'];
    case 'pulse':
      return ['-f', 'pulse', '-thread_queue_size', '1024', '-i', device || 'default'];
    case 'test':
      return ['-re', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000'];
    case 'none':
      return [];
    default:
      throw new Error(`AUDIO must be one of ${AUDIO_INPUTS.join(', ')}, not ${audio}`);
  }
}

/** Asks the token server for this camera's token; CAMERA_KEY proves which camera it is. */
export async function fetchCameraToken(serverUrl, camera, cameraKey, fetchImpl = fetch) {
  const res = await fetchImpl(new URL('/api/camera-token', serverUrl), {
    method: 'POST',
    headers: { authorization: `Bearer ${cameraKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({ camera }),
  });
  if (!res.ok) throw new Error(`camera token: HTTP ${res.status} ${await res.text()}`);
  return res.json(); // { token, whipUrl, width, height, bitrate }: the room's class decides the size
}

// purpleume:excerpt start
/**
 * FFmpeg's arguments: the webcam and the microphone in, H.264 Constrained
 * Baseline without B-frames (a keyframe every second, constant bitrate) and
 * Opus at 48 kHz out, over WHIP with the token as the bearer.
 */
export function ffmpegArgs({ video, audio, fps, width, height, bitrate, token, whipUrl }) {
  const rate = `${bitrate}k`;
  return [
    '-hide_banner', '-nostdin', '-loglevel', 'warning',
    ...video,
    ...audio,
    '-map', '0:v:0', ...(audio.length ? ['-map', '1:a:0'] : ['-an']),
    '-vf', `scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2,format=yuv420p`,
    '-r', String(fps),
    '-c:v', 'libx264', '-profile:v', 'baseline', '-preset', 'veryfast', '-tune', 'zerolatency',
    '-bf', '0', '-g', String(fps), '-keyint_min', String(fps), '-sc_threshold', '0',
    '-b:v', rate, '-maxrate', rate, '-bufsize', rate,
    ...(audio.length ? ['-c:a', 'libopus', '-ar', '48000', '-ac', '2', '-b:a', '64k'] : []),
    // -pkt_size keeps RTP packets within what the media servers forward; the
    // larger UDP buffer keeps a keyframe from stopping FFmpeg ("UDP send blocked").
    '-f', 'whip', '-pkt_size', '1200', '-ts_buffer_size', '1048576', '-authorization', token, whipUrl,
  ];
}
// purpleume:excerpt end

/**
 * Keeps the webcam on air. A WHIP session that does not come up ("Could not
 * write header": FFmpeg uses only the first ICE candidate of the answer) is
 * tried again after a second; any other stop (the webcam unplugged, the
 * network) waits longer each time, up to 30 s.
 */
export class Webcam {
  constructor({ getToken, buildArgs, ffmpeg = 'ffmpeg', spawn = nodeSpawn, log = console.log, quickRetryMs = 1_000, maxBackoffMs = 30_000 }) {
    Object.assign(this, { getToken, buildArgs, ffmpeg, spawn, log, quickRetryMs, maxBackoffMs });
    this.stopping = false;
    this.child = null;
    this.backoff = 2_000;
  }

  async run() {
    while (!this.stopping) {
      let wait;
      try {
        const answer = await this.getToken();
        const started = Date.now();
        const { code, stderr } = await this.once(this.buildArgs(answer));
        if (this.stopping) break;
        if (Date.now() - started > 60_000) this.backoff = 2_000;
        if (/Could not write header/.test(stderr)) {
          this.log('WHIP session did not come up, trying again');
          wait = this.quickRetryMs;
        } else {
          this.log(`ffmpeg exited with ${code}: ${stderr.trim().split('\n').at(-1) || 'no output'}`);
        }
      } catch (err) {
        this.log(err.message);
      }
      if (wait === undefined) {
        wait = this.backoff;
        this.backoff = Math.min(this.backoff * 2, this.maxBackoffMs);
      }
      await new Promise((r) => {
        this.wake = r;
        setTimeout(r, wait);
      });
    }
  }

  once(args) {
    return new Promise((resolve) => {
      const child = this.spawn(this.ffmpeg, args, { stdio: ['ignore', 'ignore', 'pipe'] });
      this.child = child;
      let stderr = '';
      child.stderr?.on('data', (d) => {
        stderr = (stderr + d).slice(-4000);
      });
      child.on('error', (err) => resolve({ code: -1, stderr: `could not start ${this.ffmpeg}: ${err.message}` }));
      child.on('exit', (code, signal) => {
        this.child = null;
        resolve({ code: code ?? signal, stderr });
      });
    });
  }

  /** On SIGINT FFmpeg ends its WHIP session with DELETE: viewers see the camera leave at once. */
  stop() {
    this.stopping = true;
    this.wake?.();
    this.child?.kill('SIGINT');
  }
}

// node webcam.mjs: the settings come from the environment.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const env = process.env;
  if (!env.SERVER_URL || !env.CAMERA || !env.CAMERA_KEY) {
    console.error('Set SERVER_URL (the token server), CAMERA and CAMERA_KEY');
    process.exit(1);
  }
  const fps = Number(env.FPS || 30);
  const settings = { video: env.VIDEO || 'v4l2', device: env.VIDEO_DEVICE, format: env.INPUT_FORMAT || 'mjpeg', fps };
  const audio = audioInput({ audio: env.AUDIO || 'alsa', device: env.AUDIO_DEVICE }); // fail early on a bad AUDIO
  videoInput({ ...settings, width: 1280, height: 720 }); // and on a bad VIDEO or INPUT_FORMAT
  const job = new Webcam({
    getToken: () => fetchCameraToken(env.SERVER_URL, env.CAMERA, env.CAMERA_KEY),
    buildArgs: ({ token, whipUrl, width, height, bitrate }) =>
      ffmpegArgs({ video: videoInput({ ...settings, width, height }), audio, fps, width, height, bitrate, token, whipUrl }),
    ffmpeg: env.FFMPEG_PATH || 'ffmpeg',
  });
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => job.stop());
  const input = settings.video === 'test' ? 'a test picture' : settings.device || '/dev/video0';
  console.log(`Sending ${env.CAMERA} (${input}, ${fps} fps) through ${env.SERVER_URL}`);
  await job.run();
}
