// The camera gateway: runs on a small machine on the cameras' network. For
// each camera it pulls the RTSP stream with FFmpeg, encodes H.264 Constrained
// Baseline, and publishes it into the site's room over WHIP as cam-<id>.
// FFmpeg is started again, with a fresh token, whenever the camera or the
// network drops.
//
//   SERVER_URL=https://cams.example.com GATEWAY_KEY=... \
//   CAMERA_URLS="front-door=rtsp://user:pass@192.168.1.20:554/stream1" node gateway.mjs
import { spawn as nodeSpawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

/**
 * CAMERA_URLS=id=rtsp://...;id2=rtsp://... The addresses, with the cameras'
 * passwords, stay on this machine: only the ids go to the site server.
 */
export function parseCameraUrls(list) {
  const cams = [];
  for (const part of String(list ?? '').split(';').map((s) => s.trim()).filter(Boolean)) {
    const eq = part.indexOf('=');
    const id = part.slice(0, eq).trim();
    const url = part.slice(eq + 1).trim();
    if (eq < 1 || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(id)) throw new Error(`CAMERA_URLS: "${part.split('=')[0]}" is not a camera id`);
    if (!/^rtsps?:\/\//.test(url)) throw new Error(`CAMERA_URLS: the address of ${id} must start with rtsp:// or rtsps://`);
    cams.push({ id, url });
  }
  if (!cams.length) throw new Error('Set CAMERA_URLS to id=rtsp://...;id2=rtsp://...');
  return cams;
}

/** Hides the user name and password of an RTSP address, for the log. */
export function redact(text, url) {
  try {
    const u = new URL(url);
    if (!u.username && !u.password) return text;
    const bare = `${u.protocol}//${u.host}${u.pathname}`;
    return text.split(url).join(bare).split(`${u.username}:${u.password}@`).join('');
  } catch {
    return text;
  }
}

// purpleume:excerpt start
/** Asks the site server for a camera's token. GATEWAY_KEY proves this is the gateway. */
export async function fetchCameraToken(serverUrl, gatewayKey, camera, fetchImpl = fetch) {
  const res = await fetchImpl(new URL('/api/camera-token', serverUrl), {
    method: 'POST',
    headers: { authorization: `Bearer ${gatewayKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({ camera }),
  });
  if (!res.ok) throw new Error(`camera token for ${camera}: HTTP ${res.status} ${await res.text()}`);
  return res.json(); // { token, whipUrl }
}

/**
 * FFmpeg's arguments: RTSP in over TCP, WHIP out. Most cameras send H.264
 * with B-frames or a High profile, or H.265, which browsers cannot all
 * decode, so the picture is encoded again: Constrained Baseline, no
 * B-frames, at most 720p, a keyframe every second. The camera's sound is
 * dropped: the token allows the camera source only.
 */
export function ffmpegArgs({ url, fps = 15, bitrate = '1200k', token, whipUrl }) {
  return [
    '-hide_banner', '-nostdin', '-loglevel', 'warning',
    // TCP: no lost packets on a busy network. -timeout (microseconds) ends
    // FFmpeg when the camera stops sending, so the gateway starts it again.
    '-rtsp_transport', 'tcp', '-timeout', '5000000', '-fflags', 'nobuffer', '-i', url,
    '-map', '0:v:0', '-an',
    '-vf', `scale=-2:'min(720,ih)',fps=${fps},format=yuv420p`,
    '-c:v', 'libx264', '-profile:v', 'baseline', '-preset', 'veryfast', '-tune', 'zerolatency',
    '-bf', '0', '-g', String(fps), '-keyint_min', String(fps), '-sc_threshold', '0',
    '-b:v', bitrate, '-maxrate', bitrate, '-bufsize', bitrate,
    // A larger UDP send buffer: with the default, a keyframe can fill it and
    // FFmpeg stops with "UDP send blocked" a few seconds after connecting.
    '-f', 'whip', '-pkt_size', '1200', '-ts_buffer_size', '1048576', '-authorization', token, whipUrl,
  ];
}
// purpleume:excerpt end

/**
 * Keeps one camera published: runs FFmpeg, and when it ends (the camera
 * rebooted, the network dropped, the token expired), waits and starts again
 * with a fresh token. The wait grows to a minute while the camera is down.
 */
export class Camera {
  constructor({ id, getToken, buildArgs, ffmpeg = 'ffmpeg', spawn = nodeSpawn, log = console.log, redactUrl = '', minRetryMs = 1_000, maxRetryMs = 60_000 }) {
    Object.assign(this, { id, getToken, buildArgs, ffmpeg, spawn, log, redactUrl, minRetryMs, maxRetryMs });
    this.stopping = false;
    this.child = null;
    this.retryMs = minRetryMs;
  }

  async run() {
    while (!this.stopping) {
      let ranLong = false;
      try {
        const { token, whipUrl } = await this.getToken(this.id);
        const started = Date.now();
        const { code, stderr } = await this.once(this.buildArgs({ token, whipUrl }));
        if (this.stopping) break;
        ranLong = Date.now() - started > 30_000;
        const last = redact(stderr.trim().split('\n').at(-1) ?? '', this.redactUrl);
        this.log(`${this.id}: ffmpeg exited with ${code}${last ? `: ${last}` : ''}`);
      } catch (err) {
        this.log(`${this.id}: ${redact(err.message, this.redactUrl)}`);
      }
      // A camera that streamed for a while is tried again at once; one that
      // keeps failing, less and less often.
      this.retryMs = ranLong ? this.minRetryMs : Math.min(this.retryMs * 2, this.maxRetryMs);
      await new Promise((r) => {
        this.wake = r;
        setTimeout(r, this.retryMs);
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

  /** On SIGINT FFmpeg ends its WHIP session with DELETE. */
  stop() {
    this.stopping = true;
    this.wake?.();
    this.child?.kill('SIGINT');
  }
}

// node gateway.mjs: the settings come from the environment.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const env = process.env;
  if (!env.SERVER_URL || !env.GATEWAY_KEY) {
    console.error('Set SERVER_URL (the site server) and GATEWAY_KEY');
    process.exit(1);
  }
  const cameras = parseCameraUrls(env.CAMERA_URLS).map(({ id, url }) => new Camera({
    id,
    redactUrl: url,
    getToken: (camera) => fetchCameraToken(env.SERVER_URL, env.GATEWAY_KEY, camera),
    buildArgs: ({ token, whipUrl }) => ffmpegArgs({ url, fps: Number(env.FPS || 15), bitrate: env.BITRATE || '1200k', token, whipUrl }),
    ffmpeg: env.FFMPEG_PATH || 'ffmpeg',
  }));
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => cameras.forEach((c) => c.stop()));
  console.log(`Publishing ${cameras.map((c) => c.id).join(', ')} to ${env.SERVER_URL}`);
  await Promise.all(cameras.map((c) => c.run()));
}
