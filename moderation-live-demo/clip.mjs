// npm run clip -- <file>: sends a test clip into the demo room over WHIP, as
// one more participant whose video is moderated. Nobody has to act anything
// out on camera: pick footage that shows what you want moderation to catch.
//
// Needs FFmpeg 8.1 or later built with the whip muxer
// (`ffmpeg -hide_banner -muxers | grep whip`). Reads SERVER_URL (the demo
// server, http://localhost:3000 when unset), DEMO_PASSCODE and ROOM.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/**
 * FFmpeg's arguments: the clip in a loop at its own speed, H.264 Constrained
 * Baseline without B-frames (what WHIP takes), 720p at most, Opus sound.
 */
export function ffmpegArgs({ file, token, whipUrl, loop = true }) {
  return [
    '-hide_banner', '-loglevel', 'warning',
    '-re', ...(loop ? ['-stream_loop', '-1'] : []), '-i', file,
    '-map', '0:v:0', '-map', '0:a:0?',
    '-vf', 'scale=-2:min(720\\,ih)', '-r', '30',
    '-c:v', 'libx264', '-profile:v', 'baseline', '-bf', '0', '-g', '60', '-pix_fmt', 'yuv420p',
    '-b:v', '1500k', '-maxrate', '1500k', '-bufsize', '3000k',
    '-c:a', 'libopus', '-ar', '48000', '-ac', '2', '-b:a', '64k',
    '-f', 'whip', '-pkt_size', '1200', '-ts_buffer_size', '1048576', '-authorization', token, whipUrl,
  ];
}

/** The clip's token from the demo server. */
export async function clipToken({ serverUrl, passcode, room }, fetchImpl = fetch) {
  const res = await fetchImpl(new URL('/api/token', serverUrl), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ room, passcode, clip: true }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body; // { token, identity, whipUrl }
}

async function main() {
  const file = process.argv[2];
  const { DEMO_PASSCODE: passcode, ROOM: room, SERVER_URL: serverUrl = 'http://localhost:3000' } = process.env;
  if (!file || !existsSync(file)) throw new Error('usage: npm run clip -- <video file>');
  if (!passcode || !room) throw new Error('Set DEMO_PASSCODE and ROOM (the room the page shows)');
  const { token, identity, whipUrl } = await clipToken({ serverUrl, passcode, room });
  console.log(`Sending ${file} into ${room} as ${identity}. Ctrl+C stops it.`);
  const ffmpeg = spawn('ffmpeg', ffmpegArgs({ file, token, whipUrl }), { stdio: 'inherit' });
  // Ctrl+C: FFmpeg ends its WHIP session with DELETE, and the clip leaves the room.
  process.on('SIGINT', () => ffmpeg.kill('SIGINT'));
  ffmpeg.on('exit', (code) => process.exit(code ?? 0));
  ffmpeg.on('error', (err) => {
    console.error(`FFmpeg did not start: ${err.message}`);
    process.exit(1);
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
