// Runs on the device: asks the token server for this device's token, then
// has gst-launch-1.0 capture (or generate) a picture and a sound, encode them
// for WebRTC viewers and publish them into the room with whipsink.
//
//   SERVER_URL=https://whip.example.com DEVICE=lab-pi DEVICE_KEY=... node publish.mjs
import { spawn as nodeSpawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const SOURCES = ['test', 'v4l2', 'libcamera', 'avf', 'mf'];
export const AUDIO = ['test', 'auto', 'alsa', 'none'];

/**
 * The video source, ending in raw video of the room's size and frame rate.
 * - test: a moving test pattern with the time and the device name on it.
 * - v4l2: a Linux camera (`VIDEO_DEVICE`, /dev/video0); decodebin takes raw or MJPEG.
 * - libcamera: a Raspberry Pi camera module.
 * - avf: a macOS camera (`VIDEO_DEVICE` is its index, 0).
 * - mf: a Windows camera (Media Foundation).
 */
export function videoSource({ source, device, width, height, fps, label }) {
  const raw = `video/x-raw,width=${width},height=${height},framerate=${fps}/1`;
  const fit = ['videoconvert', '!', 'videoscale', '!', 'videorate', '!', raw];
  switch (source) {
    case 'test':
      return ['videotestsrc', 'is-live=true', 'pattern=ball', '!', raw, '!', 'clockoverlay', `text=${label}`, 'halignment=left', 'valignment=bottom', 'shaded-background=true'];
    case 'v4l2':
      return ['v4l2src', `device=${device || '/dev/video0'}`, '!', 'decodebin', '!', ...fit];
    case 'libcamera':
      return ['libcamerasrc', '!', ...fit];
    case 'avf':
      return ['avfvideosrc', `device-index=${device || 0}`, '!', ...fit];
    case 'mf':
      return ['mfvideosrc', '!', ...fit];
    default:
      throw new Error(`SOURCE must be one of ${SOURCES.join(', ')}, not ${source}`);
  }
}

/** The audio source, or null for none: a test tone, the system's default input, or an ALSA device. */
export function audioSource({ audio, audioDevice }) {
  switch (audio) {
    case 'test':
      return ['audiotestsrc', 'is-live=true', 'wave=sine', 'freq=440', 'volume=0.1'];
    case 'auto':
      return ['autoaudiosrc'];
    case 'alsa':
      return ['alsasrc', `device=${audioDevice || 'default'}`];
    case 'none':
      return null;
    default:
      throw new Error(`AUDIO must be one of ${AUDIO.join(', ')}, not ${audio}`);
  }
}

/** Asks the token server for this device's token; DEVICE_KEY proves which device it is. */
export async function fetchDeviceToken(serverUrl, device, deviceKey, fetchImpl = fetch) {
  const res = await fetchImpl(new URL('/api/device-token', serverUrl), {
    method: 'POST',
    headers: { authorization: `Bearer ${deviceKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({ device }),
  });
  if (!res.ok) throw new Error(`device token: HTTP ${res.status} ${await res.text()}`);
  return res.json(); // { token, whipUrl, width, height, bitrate }: the room's class decides the size
}

// purpleume:excerpt start
/**
 * gst-launch-1.0's arguments. What WebRTC viewers need is in the caps:
 * H.264 Constrained Baseline without B-frames (or VP8), a keyframe every
 * second, RTP packets of at most 1200 bytes, Opus at 48 kHz. whipsink posts
 * the offer with the token as its bearer and sends both tracks.
 */
export function pipelineArgs({ video, audio, encoder = 'x264', fps, bitrate, token, whipUrl }) {
  const h264 = [
    'x264enc', 'tune=zerolatency', 'speed-preset=veryfast', 'bframes=0', `key-int-max=${fps}`, `bitrate=${bitrate}`, '!',
    'video/x-h264,profile=constrained-baseline', '!',
    'rtph264pay', 'config-interval=-1', 'aggregate-mode=zero-latency', 'mtu=1200',
  ];
  const vp8 = [
    'vp8enc', 'deadline=1', 'cpu-used=8', 'end-usage=cbr', `target-bitrate=${bitrate * 1000}`, `keyframe-max-dist=${fps}`, '!',
    'rtpvp8pay', 'mtu=1200', 'picture-id-mode=15-bit',
  ];
  const args = ['-e', ...video, '!', 'videoconvert', '!', 'video/x-raw,format=I420', '!', ...(encoder === 'vp8' ? vp8 : h264), '!', 'whip.sink_0'];
  if (audio) {
    args.push(...audio, '!', 'audioconvert', '!', 'audioresample', '!', 'audio/x-raw,rate=48000,channels=2', '!',
      'opusenc', 'bitrate=64000', '!', 'rtpopuspay', '!', 'whip.sink_1');
  }
  // use-link-headers: the STUN and TURN servers of the answer, for networks that block direct UDP.
  args.push('whipsink', 'name=whip', 'use-link-headers=true', `whip-endpoint=${whipUrl}`, `auth-token=${token}`);
  return args;
}
// purpleume:excerpt end

/**
 * Keeps the pipeline running. When it stops (the camera went away, the
 * network, a refused session), it waits 2 s, then longer each time up to
 * 30 s, and starts again with a fresh token.
 */
export class Publisher {
  constructor({ getToken, buildArgs, gst = 'gst-launch-1.0', spawn = nodeSpawn, log = console.log, maxBackoffMs = 30_000 }) {
    Object.assign(this, { getToken, buildArgs, gst, spawn, log, maxBackoffMs });
    this.stopping = false;
    this.child = null;
    this.backoff = 2_000;
  }

  async run() {
    while (!this.stopping) {
      try {
        const answer = await this.getToken();
        const started = Date.now();
        const { code, output } = await this.once(this.buildArgs(answer));
        if (this.stopping) break;
        if (Date.now() - started > 60_000) this.backoff = 2_000;
        const error = output.split('\n').find((l) => l.startsWith('ERROR')) ?? output.trim().split('\n').at(-1);
        this.log(`gst-launch-1.0 exited with ${code}: ${error || 'no output'}`);
      } catch (err) {
        this.log(err.message);
      }
      const wait = this.backoff;
      this.backoff = Math.min(this.backoff * 2, this.maxBackoffMs);
      await new Promise((r) => {
        this.wake = r;
        setTimeout(r, wait);
      });
    }
  }

  once(args) {
    return new Promise((resolve) => {
      const child = this.spawn(this.gst, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      this.child = child;
      let output = '';
      const keep = (d) => {
        output = (output + d).slice(-4000);
      };
      child.stdout?.on('data', keep);
      child.stderr?.on('data', keep);
      child.on('error', (err) => resolve({ code: -1, output: `could not start ${this.gst}: ${err.message}` }));
      child.on('exit', (code, signal) => {
        this.child = null;
        resolve({ code: code ?? signal, output });
      });
    });
  }

  /** With -e, SIGINT makes gst-launch send end-of-stream: whipsink ends its session with DELETE. */
  stop() {
    this.stopping = true;
    this.wake?.();
    this.child?.kill('SIGINT');
  }
}

// node publish.mjs: the settings come from the environment.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const env = process.env;
  if (!env.SERVER_URL || !env.DEVICE || !env.DEVICE_KEY) {
    console.error('Set SERVER_URL (the token server), DEVICE and DEVICE_KEY');
    process.exit(1);
  }
  const source = env.SOURCE || 'test';
  const fps = Number(env.FPS || 30);
  const settings = { source, device: env.VIDEO_DEVICE, fps, label: env.DEVICE };
  const audio = audioSource({ audio: env.AUDIO || 'test', audioDevice: env.AUDIO_DEVICE }); // fail early on a bad AUDIO
  videoSource({ ...settings, width: 1280, height: 720 }); // and on a bad SOURCE
  const job = new Publisher({
    getToken: () => fetchDeviceToken(env.SERVER_URL, env.DEVICE, env.DEVICE_KEY),
    buildArgs: ({ token, whipUrl, width, height, bitrate }) =>
      pipelineArgs({ video: videoSource({ ...settings, width, height }), audio, encoder: env.ENCODER || 'x264', fps, bitrate, token, whipUrl }),
    gst: env.GST_LAUNCH || 'gst-launch-1.0',
  });
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => job.stop());
  console.log(`Publishing ${env.DEVICE} (${source}, ${fps} fps) through ${env.SERVER_URL}`);
  await job.run();
}
