// Runs on the screen's computer (a Raspberry Pi, a Jetson, a mini PC): asks
// the token server for this screen's token, then has gst-launch-1.0 play the
// stage over WHEP with whepclientsrc and draw it straight to the display.
//
//   SERVER_URL=https://signage.example.com SCREEN=lobby SCREEN_KEY=... node play.mjs
import { spawn as nodeSpawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

/**
 * Where the picture goes.
 * - auto: GStreamer picks a window sink for the desktop.
 * - kms: the display itself, with no desktop running (a Raspberry Pi with
 *   Raspberry Pi OS Lite, a kiosk), in the display's current mode.
 * - wayland: a Wayland compositor such as cage, full screen.
 * - fake: nowhere, for checking the pipeline on a machine without a display.
 */
export const VIDEO_SINKS = {
  auto: ['autovideosink'],
  kms: ['kmssink'],
  wayland: ['waylandsink', 'fullscreen=true'],
  fake: ['fakesink', 'sync=true'],
};
/** Where the sound goes; none still receives it, so the pipeline keeps a sink for it. */
export const AUDIO_SINKS = {
  auto: ['autoaudiosink'],
  alsa: ['alsasink'],
  none: ['fakesink', 'sync=false'],
};

/** Asks the token server for this screen's token; SCREEN_KEY proves which screen it is. */
export async function fetchScreenToken(serverUrl, screen, screenKey, fetchImpl = fetch) {
  const res = await fetchImpl(new URL('/api/screen-token', serverUrl), {
    method: 'POST',
    headers: { authorization: `Bearer ${screenKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({ screen }),
  });
  if (!res.ok) throw new Error(`screen token: HTTP ${res.status} ${await res.text()}`);
  return res.json(); // { token, whepUrl }: whepUrl names the stage's identity and sources
}

// purpleume:excerpt start
/**
 * gst-launch-1.0's arguments. whepclientsrc posts the offer with the token
 * as its bearer, decodes what arrives (VP8 or H.264, Opus) with the decoders
 * GStreamer ranks highest, and adds a video_0 and an audio_0 pad when the
 * stage's tracks start. The stun-server where nothing listens keeps it from
 * asking a public STUN server: playback does not need one.
 */
export function pipelineArgs({ whepUrl, token, video = 'auto', audio = 'auto' }) {
  const videoSink = VIDEO_SINKS[video];
  const audioSink = AUDIO_SINKS[audio];
  if (!videoSink) throw new Error(`VIDEO_SINK must be one of ${Object.keys(VIDEO_SINKS).join(', ')}, not ${video}`);
  if (!audioSink) throw new Error(`AUDIO_SINK must be one of ${Object.keys(AUDIO_SINKS).join(', ')}, not ${audio}`);
  return [
    'whepclientsrc', 'name=src', 'stun-server=stun://127.0.0.1:9', 'video-codecs=<VP8,H264>', 'audio-codecs=<OPUS>',
    `signaller::whep-endpoint=${whepUrl}`, `signaller::auth-token=${token}`,
    'src.video_0', '!', 'queue', '!', 'videoconvert', '!', 'videoscale', '!', ...videoSink,
    'src.audio_0', '!', 'queue', '!', 'audioconvert', '!', 'audioresample', '!', ...audioSink,
  ];
}
// purpleume:excerpt end

/**
 * Keeps the screen playing. When the pipeline stops (the network, the media
 * node restarted, a refused session), it waits 2 s, then longer each time up
 * to 30 s, and starts again with a fresh token. While nobody is on the stage
 * the pipeline keeps running and the picture starts by itself when they are.
 */
export class Player {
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
        // A screen the server does not know will not become known by retrying fast.
        if (/HTTP 401/.test(err.message)) this.backoff = this.maxBackoffMs;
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

  /** SIGINT stops gst-launch; whepclientsrc ends its session with DELETE. */
  stop() {
    this.stopping = true;
    this.wake?.();
    this.child?.kill('SIGINT');
  }
}

// node play.mjs: the settings come from the environment.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const env = process.env;
  if (!env.SERVER_URL || !env.SCREEN || !env.SCREEN_KEY) {
    console.error('Set SERVER_URL (the token server), SCREEN and SCREEN_KEY');
    process.exit(1);
  }
  const video = env.VIDEO_SINK || 'auto';
  const audio = env.AUDIO_SINK || 'auto';
  pipelineArgs({ whepUrl: '', token: '', video, audio }); // fail early on a bad sink
  const job = new Player({
    getToken: () => fetchScreenToken(env.SERVER_URL, env.SCREEN, env.SCREEN_KEY),
    buildArgs: ({ token, whepUrl }) => pipelineArgs({ whepUrl, token, video, audio }),
    gst: env.GST_LAUNCH || 'gst-launch-1.0',
  });
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => job.stop());
  console.log(`Playing on ${env.SCREEN} (${video}, sound ${audio}) through ${env.SERVER_URL}`);
  await job.run();
}
