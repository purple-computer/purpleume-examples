// The ground-station relay: waits for the drone's video on a local address
// (MPEG-TS over UDP from a companion computer, or RTMP pushed by the
// controller app), encodes it again for an unsteady uplink, and publishes it
// into the mission room over WHIP as the aircraft, for example drone-alpha.
//
//   SERVER_URL=https://ops.example.com RELAY_KEY=... DRONE_INPUT=udp://0.0.0.0:5600 node relay.mjs
import { spawn as nodeSpawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

/**
 * FFmpeg's input arguments for the drone's feed.
 * - udp://host:port  MPEG-TS over UDP. `timeout` (microseconds) ends FFmpeg 5 s
 *   after the feed stops (landing, battery swap), so the session ends too.
 * - rtmp://host:port/app/key  FFmpeg listens and the controller app pushes to it.
 */
export function inputArgs(input) {
  if (/^udp:\/\//.test(input)) {
    const url = new URL(input);
    url.searchParams.set('timeout', '5000000');
    url.searchParams.set('overrun_nonfatal', '1');
    url.searchParams.set('fifo_size', '50000');
    return ['-fflags', 'nobuffer', '-f', 'mpegts', '-i', url.toString()];
  }
  if (/^rtmp:\/\//.test(input)) return ['-listen', '1', '-i', input];
  throw new Error('DRONE_INPUT must be udp://<host>:<port> (MPEG-TS) or rtmp://<host>:<port>/<app>/<key>');
}

// purpleume:excerpt start
/** Asks the operations server for the relay's token. RELAY_KEY proves this is the ground station. */
export async function fetchRelayToken(serverUrl, relayKey, fetchImpl = fetch) {
  const res = await fetchImpl(new URL('/api/relay-token', serverUrl), {
    method: 'POST',
    headers: { authorization: `Bearer ${relayKey}` },
  });
  if (!res.ok) throw new Error(`relay token: HTTP ${res.status} ${await res.text()}`);
  return res.json(); // { token, whipUrl }
}

/**
 * FFmpeg's arguments: the drone's feed in, WHIP out. One layer goes up, so
 * the bitrate is what the worst part of the field link carries (constant, so
 * viewers' links are measured against a steady rate), and a keyframe every
 * second lets the picture recover quickly after loss. B-frames off, baseline
 * profile, 720p at most: what the WHIP docs ask for. The sound is dropped:
 * the relay's token allows the camera source only.
 */
export function ffmpegArgs({ input, bitrate = '1500k', token, whipUrl }) {
  return [
    '-hide_banner', '-nostdin', '-loglevel', 'warning',
    ...inputArgs(input),
    '-map', '0:v:0', '-an',
    '-vf', "scale=-2:'min(720,ih)',fps=30,format=yuv420p",
    '-c:v', 'libx264', '-profile:v', 'baseline', '-preset', 'veryfast', '-tune', 'zerolatency',
    '-bf', '0', '-g', '30', '-keyint_min', '30', '-sc_threshold', '0',
    '-b:v', bitrate, '-maxrate', bitrate, '-bufsize', bitrate,
    // A larger UDP send buffer: with the default, a keyframe can fill it and
    // FFmpeg stops with "UDP send blocked" a few seconds after connecting.
    '-f', 'whip', '-pkt_size', '1200', '-ts_buffer_size', '1048576', '-authorization', token, whipUrl,
  ];
}
// purpleume:excerpt end

/**
 * Keeps the relay running for a whole mission: waits for the feed, publishes
 * while it lasts, and waits again after a landing, each time with a fresh
 * token. A WHIP session that does not come up ("Could not write header":
 * FFmpeg uses only the first ICE candidate of the answer) is tried again.
 */
export class Relay {
  constructor({ getToken, buildArgs, ffmpeg = 'ffmpeg', spawn = nodeSpawn, log = console.log, retryMs = 1_000 }) {
    Object.assign(this, { getToken, buildArgs, ffmpeg, spawn, log, retryMs });
    this.stopping = false;
    this.child = null;
    this.waiting = false;
  }

  async run() {
    while (!this.stopping) {
      try {
        const { token, whipUrl } = await this.getToken();
        const started = Date.now();
        const { code, stderr } = await this.once(this.buildArgs({ token, whipUrl }));
        if (this.stopping) break;
        if (/Error opening input|Connection timed out/.test(stderr) && Date.now() - started < 15_000) {
          // No feed yet: the drone is on the ground. Say so once.
          if (!this.waiting) this.log('waiting for the drone feed');
          this.waiting = true;
        } else if (/Could not write header/.test(stderr)) {
          this.log('WHIP session did not come up, trying again');
        } else {
          this.waiting = false;
          this.log(`feed ended (ffmpeg exited with ${code}${stderr.trim() ? `: ${stderr.trim().split('\n').at(-1)}` : ''})`);
        }
      } catch (err) {
        this.log(err.message);
      }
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

// node relay.mjs: the settings come from the environment.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const env = process.env;
  if (!env.SERVER_URL || !env.RELAY_KEY) {
    console.error('Set SERVER_URL (the operations server) and RELAY_KEY');
    process.exit(1);
  }
  const input = env.DRONE_INPUT || 'udp://0.0.0.0:5600';
  inputArgs(input); // fail early on a bad DRONE_INPUT
  const relay = new Relay({
    getToken: () => fetchRelayToken(env.SERVER_URL, env.RELAY_KEY),
    buildArgs: ({ token, whipUrl }) => ffmpegArgs({ input, bitrate: env.BITRATE || '1500k', token, whipUrl }),
    ffmpeg: env.FFMPEG_PATH || 'ffmpeg',
  });
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => relay.stop());
  console.log(`Relaying ${input} to ${env.SERVER_URL}`);
  await relay.run();
}
