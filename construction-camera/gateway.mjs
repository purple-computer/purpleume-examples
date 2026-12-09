// The site gateway (a mini PC in the site office): for every pole camera in
// cameras.json, asks the site server for that camera's token and runs one
// FFmpeg that reads the camera's RTSP stream, re-encodes it to H.264
// Constrained Baseline and publishes it into the site's room over WHIP.
//
//   SERVER_URL=https://site.example.com GATEWAY_KEY=... CAMERAS_FILE=cameras.json node gateway.mjs
import { spawn as nodeSpawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

/** Camera names become identities (cam-<name>): lowercase letters, digits and dashes. */
export const CAMERA_NAME = /^[a-z0-9][a-z0-9-]{0,30}$/;

/** Reads cameras.json: [{ "name": "crane-north", "url": "rtsp://user:pass@10.0.0.21:554/stream1" }, ...]. */
export function parseCameras(text) {
  const list = JSON.parse(text);
  if (!Array.isArray(list) || list.length === 0) throw new Error('cameras.json: a list of { name, url }');
  for (const c of list) {
    if (!CAMERA_NAME.test(c?.name ?? '')) throw new Error(`cameras.json: bad name ${JSON.stringify(c?.name)}`);
    if (!/^rtsps?:\/\//.test(c?.url ?? '')) throw new Error(`cameras.json: ${c.name}: url must start with rtsp://`);
  }
  if (new Set(list.map((c) => c.name)).size !== list.length) throw new Error('cameras.json: names must be unique');
  return list;
}

// purpleume:excerpt start
/** Asks the site server for one camera's token. GATEWAY_KEY proves this is the site gateway. */
export async function fetchCameraToken(serverUrl, gatewayKey, camera, fetchImpl = fetch) {
  const res = await fetchImpl(new URL('/api/camera-token', serverUrl), {
    method: 'POST',
    headers: { authorization: `Bearer ${gatewayKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({ camera }),
  });
  if (!res.ok) throw new Error(`${camera}: camera token: HTTP ${res.status} ${await res.text()}`);
  return res.json(); // { token, whipUrl }
}

/**
 * FFmpeg's arguments for one pole camera. IP cameras usually send H.264 High
 * profile with B-frames, which WHIP does not take, so the picture is always
 * encoded again: baseline, no B-frames, 720p at most, 15 fps (enough to watch
 * a site, and half the uplink of 30), a keyframe every 2 s, constant bitrate.
 * The camera's sound is dropped (-an): the token allows only the camera source.
 */
export function ffmpegArgs({ url, token, whipUrl }) {
  return [
    '-hide_banner', '-nostdin', '-loglevel', 'warning',
    // RTSP over TCP survives site Wi-Fi and 4G routers better than UDP; give up after 10 s of silence.
    '-rtsp_transport', 'tcp', '-timeout', '10000000', '-i', url,
    '-map', '0:v:0', '-an',
    '-vf', "scale=-2:'min(720,ih)',fps=15,format=yuv420p",
    '-c:v', 'libx264', '-profile:v', 'baseline', '-preset', 'veryfast', '-tune', 'zerolatency',
    '-bf', '0', '-g', '30', '-keyint_min', '30', '-sc_threshold', '0',
    '-b:v', '1000k', '-maxrate', '1000k', '-bufsize', '1000k',
    // A larger UDP send buffer: with the default, a keyframe can fill it and
    // FFmpeg stops with "UDP send blocked" a few seconds after connecting.
    '-f', 'whip', '-pkt_size', '1200', '-ts_buffer_size', '1048576', '-authorization', token, whipUrl,
  ];
}
// purpleume:excerpt end

/**
 * Keeps one camera's FFmpeg running. A WHIP session that does not come up
 * ("Could not write header": FFmpeg uses only the first ICE candidate of the
 * answer) is tried again after a second; any other stop (the camera rebooting,
 * the uplink gone) waits longer each time, up to 30 s.
 */
export class CameraStream {
  constructor({ name, getToken, buildArgs, ffmpeg = 'ffmpeg', spawn = nodeSpawn, log = console.log, quickRetryMs = 1_000, maxBackoffMs = 30_000 }) {
    Object.assign(this, { name, getToken, buildArgs, ffmpeg, spawn, log, quickRetryMs, maxBackoffMs });
    this.stopping = false;
    this.child = null;
    this.backoff = 2_000;
  }

  async run() {
    while (!this.stopping) {
      let wait;
      try {
        const { token, whipUrl } = await this.getToken();
        const started = Date.now();
        const { code, stderr } = await this.once(this.buildArgs({ token, whipUrl }));
        if (this.stopping) break;
        if (Date.now() - started > 60_000) this.backoff = 2_000;
        if (/Could not write header/.test(stderr)) {
          this.log(`${this.name}: WHIP session did not come up, trying again`);
          wait = this.quickRetryMs;
        } else {
          this.log(`${this.name}: ffmpeg exited with ${code}: ${lastLine(stderr) || 'no output'}`);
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

  /** On SIGINT FFmpeg ends its WHIP session with DELETE: the tile goes at once. */
  stop() {
    this.stopping = true;
    this.wake?.();
    this.child?.kill('SIGINT');
  }
}

function lastLine(text) {
  return text.trim().split('\n').at(-1) ?? '';
}

// node gateway.mjs: one CameraStream per camera in CAMERAS_FILE.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const env = process.env;
  if (!env.SERVER_URL || !env.GATEWAY_KEY) {
    console.error('Set SERVER_URL (the site server) and GATEWAY_KEY');
    process.exit(1);
  }
  const cameras = parseCameras(await readFile(env.CAMERAS_FILE || 'cameras.json', 'utf8'));
  const streams = cameras.map((c) => new CameraStream({
    name: c.name,
    getToken: () => fetchCameraToken(env.SERVER_URL, env.GATEWAY_KEY, c.name),
    buildArgs: ({ token, whipUrl }) => ffmpegArgs({ url: c.url, token, whipUrl }),
    ffmpeg: env.FFMPEG_PATH || 'ffmpeg',
  }));
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => streams.forEach((s) => s.stop()));
  console.log(`Sending ${cameras.map((c) => c.name).join(', ')} to ${env.SERVER_URL}`);
  await Promise.all(streams.map((s) => s.run()));
}
