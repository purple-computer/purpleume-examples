// The classroom PC's side: asks the class server for a token, then runs
// FFmpeg, which captures the wall camera and the room microphone, encodes
// H.264 Constrained Baseline and Opus, and publishes both into the class room
// over WHIP. When FFmpeg stops (a network drop, a camera unplugged), it asks
// for a fresh token and starts again.
//
//   SERVER_URL=https://class.example.com CAMERA_KEY=... CAPTURE=linux node camera.mjs
import { spawn as nodeSpawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

/**
 * FFmpeg's input arguments for each kind of classroom PC. `video` and `audio`
 * are the device names (`ffmpeg -sources` or `-list_devices true` shows them).
 * `test` needs no hardware: a moving test picture and a tone.
 */
export function captureArgs({ capture, video, audio }) {
  switch (capture) {
    case 'test':
      return ['-re', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30', '-re', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000'];
    case 'linux': // a UVC camera and an ALSA microphone
      return ['-thread_queue_size', '512', '-f', 'v4l2', '-framerate', '30', '-video_size', '1280x720', '-i', video || '/dev/video0',
        '-thread_queue_size', '512', '-f', 'alsa', '-i', audio || 'default'];
    case 'windows': // DirectShow names, for example "HD Pro Webcam C920"
      return ['-f', 'dshow', '-rtbufsize', '100M', '-video_size', '1280x720', '-framerate', '30', '-i', `video=${video}:audio=${audio}`];
    case 'mac': // AVFoundation indexes or names, for example 0 and 1
      return ['-f', 'avfoundation', '-framerate', '30', '-video_size', '1280x720', '-i', `${video || '0'}:${audio || '0'}`];
    default:
      throw new Error(`CAPTURE must be test, linux, windows or mac, not ${capture}`);
  }
}

/** Which input the picture and the sound come from: two inputs, or one with both. */
function mapArgs(capture) {
  return capture === 'test' || capture === 'linux' ? ['-map', '0:v:0', '-map', '1:a:0'] : ['-map', '0:v:0', '-map', '0:a:0'];
}

// purpleume:excerpt start
/** Asks the class server for the camera's token. CAMERA_KEY proves this is the classroom PC. */
export async function fetchCameraToken(serverUrl, cameraKey, fetchImpl = fetch) {
  const res = await fetchImpl(new URL('/api/camera-token', serverUrl), {
    method: 'POST',
    headers: { authorization: `Bearer ${cameraKey}` },
  });
  if (!res.ok) throw new Error(`camera token: HTTP ${res.status} ${await res.text()}`);
  return res.json(); // { token, whipUrl }: the token is the stream key
}

/**
 * FFmpeg's arguments: the classroom devices in, WHIP out. The encoder
 * settings are the ones the WHIP docs ask for: H.264 baseline without
 * B-frames, a keyframe every 2 s, constant bitrate within a 720p room's limit,
 * Opus at 48 kHz, and RTP payloads of at most 1200 bytes.
 */
export function ffmpegArgs({ capture, video, audio, token, whipUrl }) {
  return [
    '-hide_banner', '-nostdin', '-loglevel', 'warning',
    ...captureArgs({ capture, video, audio }),
    ...mapArgs(capture),
    '-vf', "scale=-2:'min(720,ih)',fps=30,format=yuv420p",
    '-c:v', 'libx264', '-profile:v', 'baseline', '-preset', 'veryfast', '-tune', 'zerolatency',
    '-bf', '0', '-g', '60', '-keyint_min', '60', '-sc_threshold', '0',
    '-b:v', '1500k', '-maxrate', '1500k', '-bufsize', '1500k',
    '-c:a', 'libopus', '-ar', '48000', '-ac', '2', '-b:a', '64k',
    // A larger UDP send buffer: with the default, a keyframe can fill it and
    // FFmpeg stops with "UDP send blocked" a few seconds after connecting.
    '-f', 'whip', '-pkt_size', '1200', '-ts_buffer_size', '1048576', '-authorization', token, whipUrl,
  ];
}
// purpleume:excerpt end

/**
 * Keeps FFmpeg running. A WHIP session that does not come up ("Could not write
 * header": FFmpeg uses only the first ICE candidate of the answer) is tried
 * again after a second; any other stop waits longer each time, up to 30 s.
 */
export class CameraStream {
  constructor({ getToken, buildArgs, ffmpeg = 'ffmpeg', spawn = nodeSpawn, log = console.log, quickRetryMs = 1_000, maxBackoffMs = 30_000 }) {
    Object.assign(this, { getToken, buildArgs, ffmpeg, spawn, log, quickRetryMs, maxBackoffMs });
    this.stopping = false;
    this.child = null;
    this.backoff = 2_000;
  }

  /** Runs until stop(). Resolves when the last FFmpeg has exited. */
  async run() {
    while (!this.stopping) {
      let wait;
      try {
        const { token, whipUrl } = await this.getToken();
        const started = Date.now();
        const { code, stderr } = await this.once(this.buildArgs({ token, whipUrl }));
        if (this.stopping) break;
        if (Date.now() - started > 60_000) this.backoff = 2_000; // it ran for a while: start over
        if (/Could not write header/.test(stderr)) {
          this.log(`WHIP session did not come up, trying again: ${lastLine(stderr)}`);
          wait = this.quickRetryMs;
        } else {
          this.log(`ffmpeg exited with ${code}: ${lastLine(stderr) || 'no output'}`);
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

  /** Ends the WHIP session cleanly: on SIGINT FFmpeg sends DELETE to the server. */
  stop() {
    this.stopping = true;
    this.wake?.();
    this.child?.kill('SIGINT');
  }
}

function lastLine(text) {
  return text.trim().split('\n').at(-1) ?? '';
}

// node camera.mjs: the settings come from the environment.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const env = process.env;
  if (!env.SERVER_URL || !env.CAMERA_KEY) {
    console.error('Set SERVER_URL (the class server) and CAMERA_KEY');
    process.exit(1);
  }
  const capture = env.CAPTURE || 'test';
  const stream = new CameraStream({
    getToken: () => fetchCameraToken(env.SERVER_URL, env.CAMERA_KEY),
    buildArgs: ({ token, whipUrl }) => ffmpegArgs({ capture, video: env.VIDEO_DEVICE, audio: env.AUDIO_DEVICE, token, whipUrl }),
    ffmpeg: env.FFMPEG_PATH || 'ffmpeg',
  });
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => stream.stop());
  console.log(`Streaming the classroom (${capture}) to ${env.SERVER_URL}`);
  await stream.run();
}
