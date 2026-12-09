// The playout worker: one FFmpeg process per room that reads a file in real
// time, encodes it to H.264 Constrained Baseline and Opus, and publishes it
// into the room with FFmpeg's whip muxer. It tells the room's pages when
// playback starts and ends with a message on the "playout" topic.
import { spawn as nodeSpawn, execFile } from 'node:child_process';

// The WHIP endpoint of the region in the token. During the beta: global.
export const WHIP_URL = 'https://global.rtc.purpleume.com/whip';
export const PLAYOUT_IDENTITY = 'playout';
export const TOPIC = 'playout';
// The built-in source: a moving test picture with a tone, for a first try
// without any file.
export const TEST_PATTERN = 'test-pattern';

// purpleume:excerpt start
// What the playout participant may do: publish one video and one audio track.
// subscribe: false, because a WHIP publisher receives nothing.
export const PLAYOUT_GRANTS = { publish: true, subscribe: false, sources: ['camera', 'microphone'], message: false };

/**
 * Seconds the playout token stays valid. WHIP checks it on each POST only, so
 * it must outlive the file plus the time a reconnect could come (docs: event
 * length + 1 hour), at most 24 hours. A loop runs until stopped: 24 hours.
 */
export function playoutTtl(durationSeconds, loop) {
  if (loop || !Number.isFinite(durationSeconds) || durationSeconds <= 0) return 86_400;
  return Math.min(86_400, Math.ceil(durationSeconds) + 3_600);
}

/**
 * FFmpeg's arguments. The encoder settings follow the WHIP docs: H.264
 * baseline without B-frames, a keyframe every 2 s, constant bitrate within a
 * 720p room's limit, Opus at 48 kHz. Pictures larger than 720p are scaled
 * down, because the room's class is 720p.
 */
export function ffmpegArgs({ input, loop, token, whipUrl = WHIP_URL }) {
  const source = input === TEST_PATTERN
    ? ['-re', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30', '-re', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000']
    : ['-re', ...(loop ? ['-stream_loop', '-1'] : []), '-i', input];
  const map = input === TEST_PATTERN ? ['-map', '0:v:0', '-map', '1:a:0'] : ['-map', '0:v:0', '-map', '0:a:0?'];
  return [
    '-hide_banner', '-nostdin', '-loglevel', 'warning',
    ...source,
    ...map,
    '-vf', "scale=-2:'min(720,ih)':flags=bicubic,fps=30,format=yuv420p",
    '-c:v', 'libx264', '-profile:v', 'baseline', '-preset', 'veryfast', '-tune', 'zerolatency',
    '-bf', '0', '-g', '60', '-keyint_min', '60', '-sc_threshold', '0',
    '-b:v', '1500k', '-maxrate', '1500k', '-bufsize', '1500k',
    '-c:a', 'libopus', '-ar', '48000', '-ac', '2', '-b:a', '96k',
    // A larger UDP send buffer (FFmpeg 8.1's whip can stop after a few seconds
    // without it) and RTP payloads of at most 1200 bytes, as the WHIP docs ask.
    '-f', 'whip', '-ts_buffer_size', '1048576', '-pkt_size', '1200', '-authorization', token, whipUrl,
  ];
}
// purpleume:excerpt end

/** The length of a file in seconds, from ffprobe, or NaN. */
export function probeDuration(ffprobe, file) {
  return new Promise((resolve) => {
    execFile(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { timeout: 15_000 }, (err, stdout) => {
      resolve(err ? Number.NaN : Number.parseFloat(stdout));
    });
  });
}

/**
 * Runs and tracks the playouts. Everything it talks to is passed in, so the
 * tests can replace FFmpeg and the REST API.
 */
export class Playouts {
  /**
   * @param {object} deps
   * @param {import('@purpleume/server').AccessToken} deps.signer
   * @param {import('@purpleume/server').PurpleumeClient} deps.client
   * @param {string} [deps.ffmpeg]
   * @param {string} [deps.ffprobe]
   * @param {typeof nodeSpawn} [deps.spawn]
   * @param {(f: string) => Promise<number>} [deps.probe]
   * @param {number} [deps.announceAfterMs] time FFmpeg gets to connect before "playing" is sent
   * @param {number} [deps.connectAttempts] WHIP sessions tried before the playout counts as failed
   * @param {number} [deps.retryDelayMs] wait between those tries
   * @param {(line: string) => void} [deps.log]
   */
  constructor({ signer, client, ffmpeg = 'ffmpeg', ffprobe = 'ffprobe', spawn = nodeSpawn, probe, announceAfterMs = 4_000, connectAttempts = 5, retryDelayMs = 1_000, log = console.log }) {
    Object.assign(this, { signer, client, ffmpeg, spawn, announceAfterMs, connectAttempts, retryDelayMs, log });
    this.probe = probe ?? ((f) => probeDuration(ffprobe, f));
    /** @type {Map<string, {title: string, loop: boolean, state: string, startedAt: number, child: any, running: boolean, stopping: boolean, error?: string}>} */
    this.rooms = new Map();
  }

  status() {
    return [...this.rooms].map(([room, p]) => ({ room, title: p.title, loop: p.loop, state: p.state, startedAt: p.startedAt, error: p.error }));
  }

  /** Starts `input` (a file path or TEST_PATTERN) in `room`, after stopping what plays there. */
  async start({ room, input, title, loop }) {
    await this.stop(room);
    const duration = input === TEST_PATTERN ? Number.NaN : await this.probe(input);
    const token = this.signer.mint({
      room,
      identity: PLAYOUT_IDENTITY,
      name: title,
      ttl: playoutTtl(duration, loop || input === TEST_PATTERN),
      grants: PLAYOUT_GRANTS,
    });
    const p = { title, loop, state: 'starting', startedAt: Date.now(), child: null, running: false, stopping: false };
    this.rooms.set(room, p);
    this.log(`playout ${room}: start ${title}${loop ? ' (loop)' : ''}`);

    const launch = (attempt) => {
      const child = this.spawn(this.ffmpeg, ffmpegArgs({ input, loop, token }), { stdio: ['ignore', 'ignore', 'pipe'] });
      p.child = child;
      p.running = true;
      let stderr = '';
      child.stderr?.on('data', (d) => {
        stderr = (stderr + d).slice(-2000);
      });

      // FFmpeg prints nothing when the WHIP session is up, so "playing" is sent
      // once it has run for a few seconds without exiting.
      const announce = setTimeout(() => {
        if (this.rooms.get(room) !== p || p.state !== 'starting') return;
        p.state = 'playing';
        this.message(room, { state: 'playing', title, loop });
      }, this.announceAfterMs);

      child.on('exit', (code, signal) => {
        p.running = false;
        clearTimeout(announce);
        if (this.rooms.get(room) !== p) return;
        if (p.stopping || code === 0) {
          p.state = 'ended';
          this.log(`playout ${room}: ${p.stopping ? 'stopped' : 'file ended'}`);
          this.message(room, { state: 'ended', title });
          return;
        }
        const error = stderr.trim().split('\n').slice(-3).join(' ') || `ffmpeg exited with ${code ?? signal}`;
        // FFmpeg tries only the first ICE candidate of the WHIP answer. When
        // that one is TCP or an address family this host cannot reach, the
        // session never comes up ("Could not write header"); a new session
        // usually gets a usable first candidate, so try again a few times.
        if (p.state === 'starting' && attempt < this.connectAttempts && /Could not write header/.test(stderr)) {
          this.log(`playout ${room}: WHIP connect failed (attempt ${attempt} of ${this.connectAttempts}), trying again`);
          setTimeout(() => {
            if (this.rooms.get(room) === p && !p.stopping) launch(attempt + 1);
          }, this.retryDelayMs);
          return;
        }
        p.state = 'failed';
        p.error = error;
        this.log(`playout ${room}: failed: ${p.error}`);
        this.message(room, { state: 'ended', title });
        // A stuck or broken FFmpeg can leave a frozen picture: take the
        // playout participant out of the room.
        this.client.participants.remove(room, PLAYOUT_IDENTITY).catch(() => {});
      });
      child.on('error', (err) => {
        p.state = 'failed';
        p.error = `could not start ${this.ffmpeg}: ${err.message}`;
        this.log(`playout ${room}: ${p.error}`);
      });
    };
    launch(1);
    return this.status().find((s) => s.room === room);
  }

  /** Stops the playout in `room`, if any. FFmpeg ends its WHIP session (DELETE) on SIGINT. */
  async stop(room) {
    const p = this.rooms.get(room);
    if (!p || !['starting', 'playing'].includes(p.state)) return false;
    p.stopping = true;
    if (!p.running) {
      // Between two connect attempts: nothing is running.
      p.state = 'ended';
      this.message(room, { state: 'ended', title: p.title });
      return true;
    }
    const exited = new Promise((resolve) => p.child.once('exit', resolve));
    p.child.kill('SIGINT');
    const timer = setTimeout(() => p.child.kill('SIGKILL'), 5_000);
    await exited;
    clearTimeout(timer);
    return true;
  }

  async stopAll() {
    await Promise.all([...this.rooms.keys()].map((r) => this.stop(r)));
  }

  /** Posts a message on the playout topic. The room must be open (FFmpeg itself is in it). */
  message(room, body) {
    this.client.rooms.sendMessage(room, { payload: JSON.stringify(body), topic: TOPIC }).catch((err) => {
      this.log(`playout ${room}: message not sent (${err.code ?? err.message})`);
    });
  }
}
