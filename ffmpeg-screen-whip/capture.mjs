// Runs on the machine whose screen is shown: asks the wall server for this
// machine's token, then has FFmpeg capture the desktop, encode it for text
// (few frames, sharp pictures) and publish it into the wall room over WHIP.
//
//   SERVER_URL=https://wall.example.com MACHINE=build-01 MACHINE_KEY=... node capture.mjs
import { spawn as nodeSpawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

/** The capture input for this operating system, or `test` for a test picture. */
export function defaultCapture(platform = process.platform) {
  return { win32: 'gdigrab', darwin: 'avfoundation', linux: 'x11grab' }[platform] ?? 'test';
}

/**
 * FFmpeg's input arguments.
 * - gdigrab: Windows, any GPU, the whole desktop.
 * - ddagrab: Windows 8 and later, Desktop Duplication on the GPU: less CPU than gdigrab.
 * - avfoundation: macOS, `SCREEN` such as "Capture screen 0"; needs Screen Recording permission.
 * - x11grab: Linux with X11, `SCREEN` is the display such as :0.0 (Wayland: not supported).
 */
export function captureArgs({ capture, fps, screen }) {
  switch (capture) {
    case 'gdigrab':
      return ['-f', 'gdigrab', '-framerate', String(fps), '-draw_mouse', '1', '-i', 'desktop'];
    case 'ddagrab':
      return ['-f', 'lavfi', '-i', `ddagrab=output_idx=${screen || 0}:framerate=${fps}:draw_mouse=1,hwdownload,format=bgra`];
    case 'avfoundation':
      return ['-f', 'avfoundation', '-capture_cursor', '1', '-framerate', String(fps), '-i', `${screen || 'Capture screen 0'}:none`];
    case 'x11grab':
      return ['-f', 'x11grab', '-framerate', String(fps), '-draw_mouse', '1', '-i', screen || process.env.DISPLAY || ':0.0'];
    case 'test':
      return ['-re', '-f', 'lavfi', '-i', `testsrc2=size=1920x1080:rate=${fps}`];
    default:
      throw new Error(`CAPTURE must be gdigrab, ddagrab, avfoundation, x11grab or test, not ${capture}`);
  }
}

// purpleume:excerpt start
/** Asks the wall server for this machine's token; MACHINE_KEY proves which machine it is. */
export async function fetchMachineToken(serverUrl, machine, machineKey, fetchImpl = fetch) {
  const res = await fetchImpl(new URL('/api/machine-token', serverUrl), {
    method: 'POST',
    headers: { authorization: `Bearer ${machineKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({ machine }),
  });
  if (!res.ok) throw new Error(`machine token: HTTP ${res.status} ${await res.text()}`);
  return res.json(); // { token, whipUrl, height, bitrate }: the room's class decides the size
}

/**
 * FFmpeg's arguments. A screen is mostly still with small sharp details: a
 * low frame rate leaves more bits for each picture, so text stays readable.
 * The picture is scaled to fit the room's class (720p or 1080p) without
 * stretching; H.264 baseline without B-frames, a keyframe every 2 s, constant
 * bitrate. No sound: this is a picture of a screen.
 */
export function ffmpegArgs({ capture, fps = 10, screen, height, bitrate, token, whipUrl }) {
  const width = Math.round((height * 16) / 9);
  return [
    '-hide_banner', '-nostdin', '-loglevel', 'warning',
    ...captureArgs({ capture, fps, screen }),
    '-map', '0:v:0', '-an',
    '-vf', `scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos,format=yuv420p`,
    '-r', String(fps),
    '-c:v', 'libx264', '-profile:v', 'baseline', '-preset', 'veryfast', '-tune', 'zerolatency',
    '-bf', '0', '-g', String(fps * 2), '-keyint_min', String(fps * 2), '-sc_threshold', '0',
    '-b:v', bitrate, '-maxrate', bitrate, '-bufsize', bitrate,
    // A larger UDP send buffer: with the default, a keyframe can fill it and
    // FFmpeg stops with "UDP send blocked" a few seconds after connecting.
    '-f', 'whip', '-pkt_size', '1200', '-ts_buffer_size', '1048576', '-authorization', token, whipUrl,
  ];
}
// purpleume:excerpt end

/**
 * Keeps the capture running. A WHIP session that does not come up ("Could not
 * write header": FFmpeg uses only the first ICE candidate of the answer) is
 * tried again after a second; any other stop (a display change, the network)
 * waits longer each time, up to 30 s.
 */
export class Capture {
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

  /** On SIGINT FFmpeg ends its WHIP session with DELETE: the wall greys the tile at once. */
  stop() {
    this.stopping = true;
    this.wake?.();
    this.child?.kill('SIGINT');
  }
}

// node capture.mjs: the settings come from the environment.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const env = process.env;
  if (!env.SERVER_URL || !env.MACHINE || !env.MACHINE_KEY) {
    console.error('Set SERVER_URL (the wall server), MACHINE and MACHINE_KEY');
    process.exit(1);
  }
  const capture = env.CAPTURE || defaultCapture();
  const fps = Number(env.FPS || 10);
  captureArgs({ capture, fps, screen: env.SCREEN }); // fail early on a bad CAPTURE
  const job = new Capture({
    getToken: () => fetchMachineToken(env.SERVER_URL, env.MACHINE, env.MACHINE_KEY),
    buildArgs: ({ token, whipUrl, height, bitrate }) => ffmpegArgs({ capture, fps, screen: env.SCREEN, height, bitrate, token, whipUrl }),
    ffmpeg: env.FFMPEG_PATH || 'ffmpeg',
  });
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => job.stop());
  console.log(`Capturing ${env.MACHINE} (${capture}, ${fps} fps) for ${env.SERVER_URL}`);
  await job.run();
}
