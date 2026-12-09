// Turns the per-track files of a room (as go-recorder writes them) into one
// MP4: a grid of the participants' cameras, each placed at the moment it
// started, with everyone's audio mixed into one track.
//
//   node compose.mjs recordings/standup [composite.mp4]
import { execFile, spawn as nodeSpawn } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** go-recorder's file names: <start in ms>-<identity>-<source>-<kind>.mkv. */
const RECORDING = /^(\d+)-(.+)-(camera|microphone|screen)-(audio|video)\.mkv$/;
export const OUTPUT = { width: 1280, height: 720, fps: 30 };
const BACKGROUND = '0x1e1e24';

/** Parses one file name, or null for anything else in the folder. */
export function parseRecordingName(file) {
  const m = RECORDING.exec(file);
  return m ? { file, startMs: Number(m[1]), identity: m[2], source: m[3], kind: m[4] } : null;
}

/** Display names are user input: keep letters, digits, spaces and . _ - only, for the drawtext filter. */
export function cleanLabel(name) {
  return [...String(name).normalize('NFC').replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/\s+/g, ' ').trim()].slice(0, 40).join('') || 'Guest';
}

/** Columns and rows for n tiles: 1, 2 side by side, 2x2, 3x3, ... */
export function grid(n) {
  const cols = Math.ceil(Math.sqrt(n));
  return { cols, rows: Math.ceil(n / cols) };
}

/**
 * What goes where. One tile per participant (a screen share gets a tile of
 * its own), in the order they first appeared. A person can have several files
 * of one kind when the recorder started a new set after a reconnect; each is
 * placed at its own start.
 * @param {{ file: string, durationMs: number }[]} files  the folder's files with their lengths
 * @param {Record<string, string>} names  identity -> display name
 */
export function plan(files, names = {}) {
  const tracks = files.map((f) => ({ ...parseRecordingName(f.file), durationMs: f.durationMs })).filter((t) => t.kind);
  if (tracks.length === 0) throw new Error('no recordings (<ms>-<identity>-<source>-<kind>.mkv) in this folder');
  const t0 = Math.min(...tracks.map((t) => t.startMs));
  const totalMs = Math.max(...tracks.map((t) => t.startMs + t.durationMs)) - t0;
  const tiles = new Map();
  for (const t of [...tracks].sort((a, b) => a.startMs - b.startMs)) {
    const key = t.source === 'screen' ? `${t.identity} screen` : t.identity;
    if (!tiles.has(key)) tiles.set(key, { label: cleanLabel(names[t.identity] ?? t.identity) + (t.source === 'screen' ? ' (screen)' : ''), videos: [] });
    if (t.kind === 'video') tiles.get(key).videos.push({ ...t, offsetMs: t.startMs - t0 });
  }
  const audios = tracks.filter((t) => t.kind === 'audio').map((t) => ({ ...t, offsetMs: t.startMs - t0 }));
  return { totalMs, tiles: [...tiles.values()], audios };
}

const inputCount = (args) => args.filter((a) => a === '-i').length;
const drawLabel = (text, h, font) => `drawtext=text='${text}':x=12:y=h-th-12:fontsize=${Math.max(14, Math.round(h / 18))}:fontcolor=white:box=1:boxcolor=black@0.5${font ? `:fontfile='${font}'` : ''}`;

/**
 * FFmpeg's arguments for a plan. Every video is cut to start at zero, brought
 * to a fixed frame rate (live files vary), fitted into its tile, and padded
 * with the background before its start and after its end (tpad), so all tiles
 * are as long as the room. xstack lays the tiles out; each audio is delayed to
 * its start (adelay) and amix mixes them without lowering anyone's level, with
 * a limiter after it. The MP4 starts playing before it is fully downloaded.
 */
// purpleume:excerpt start
export function ffmpegArgs(p, out, { font } = {}) {
  const { cols, rows } = grid(p.tiles.length);
  const w = Math.floor(OUTPUT.width / cols / 2) * 2;
  const h = Math.floor(OUTPUT.height / rows / 2) * 2;
  const total = (p.totalMs / 1000).toFixed(3);
  const inputs = [];
  const graph = [];
  p.tiles.forEach((tile, i) => {
    const layers = [`color=c=${BACKGROUND}:s=${w}x${h}:r=${OUTPUT.fps}:d=${total}[bg${i}]`];
    let last = `bg${i}`;
    tile.videos.forEach((v, j) => {
      // A browser lowers its resolution when the network is poor; without
      // -reinit_filter 0 FFmpeg rebuilds the chain mid-file and the timing restarts.
      inputs.push('-reinit_filter', '0', '-i', v.file);
      const n = inputCount(inputs) - 1;
      layers.push(`[${n}:v]setpts=PTS-STARTPTS,fps=${OUTPUT.fps},scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=${BACKGROUND},tpad=start_duration=${(v.offsetMs / 1000).toFixed(3)}:color=${BACKGROUND}[v${i}_${j}]`);
      layers.push(`[${last}][v${i}_${j}]overlay=eof_action=pass[o${i}_${j}]`);
      last = `o${i}_${j}`;
    });
    graph.push(...layers, `[${last}]${drawLabel(tile.label, h, font)},trim=duration=${total}[t${i}]`);
  });
  const layout = p.tiles.map((_, i) => `${(i % cols) * w}_${Math.floor(i / cols) * h}`).join('|');
  graph.push(p.tiles.length === 1 ? '[t0]null[vout]' : `${p.tiles.map((_, i) => `[t${i}]`).join('')}xstack=inputs=${p.tiles.length}:layout=${layout}:fill=${BACKGROUND}[vout]`);
  p.audios.forEach((a, k) => {
    inputs.push('-i', a.file);
    graph.push(`[${inputCount(inputs) - 1}:a]asetpts=PTS-STARTPTS,aresample=48000,adelay=${a.offsetMs}:all=1[a${k}]`);
  });
  const mix = p.audios.length ? `${p.audios.map((_, k) => `[a${k}]`).join('')}amix=inputs=${p.audios.length}:duration=longest:normalize=0,alimiter=limit=0.9,atrim=duration=${total}[aout]` : null;
  if (mix) graph.push(mix);
  return [
    '-hide_banner', '-nostdin', '-loglevel', 'warning', '-y',
    ...inputs,
    '-filter_complex', graph.join(';'),
    '-map', '[vout]', ...(mix ? ['-map', '[aout]'] : []),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-r', String(OUTPUT.fps),
    ...(mix ? ['-c:a', 'aac', '-b:a', '128k'] : []),
    '-movflags', '+faststart', out,
  ];
}
// purpleume:excerpt end

/**
 * The length of a file in milliseconds. Files written live have no duration
 * in their header, so ffprobe lists the packets' timestamps and the length is
 * the last one minus the first (no decoding: quick even for an hour).
 */
export function probeDurationMs(ffprobe, file) {
  return new Promise((resolve, reject) => {
    execFile(ffprobe, packetTimesArgs(file), { timeout: 120_000, maxBuffer: 64 * 1024 * 1024 }, (err, stdout) => {
      if (err) return reject(new Error(`ffprobe ${file}: ${err.message}`));
      resolve(durationFromPacketTimes(stdout));
    });
  });
}

export const packetTimesArgs = (file) => ['-v', 'error', '-select_streams', '0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', file];

/** ffprobe's list of packet times (seconds, one per line) -> milliseconds from the first to the last. */
export function durationFromPacketTimes(text) {
  const times = text.split('\n').map(Number.parseFloat).filter(Number.isFinite);
  return times.length < 2 ? 0 : Math.round((Math.max(...times.slice(-50)) - times[0]) * 1000);
}

/**
 * Composes one room's folder into `out`.
 * @param {object} o
 * @param {string} o.dir
 * @param {string} o.out
 * @param {Record<string, string>} [o.names]
 * @param {string} [o.ffmpeg]
 * @param {(file: string) => Promise<number>} [o.probe]
 * @param {typeof nodeSpawn} [o.spawn]
 */
export async function compose({ dir, out, names = {}, ffmpeg = 'ffmpeg', ffprobe = 'ffprobe', probe, spawn = nodeSpawn, font }) {
  const found = (await readdir(dir)).filter((f) => parseRecordingName(f)).map((f) => join(dir, f));
  const files = [];
  for (const file of found) files.push({ file, durationMs: await (probe ?? ((f) => probeDurationMs(ffprobe, f)))(file) });
  // The plan works on file names; keep the folder in the paths FFmpeg opens.
  const p = plan(files.map((f) => ({ file: f.file.slice(dir.length + 1), durationMs: f.durationMs })), names);
  for (const t of [...p.tiles.flatMap((x) => x.videos), ...p.audios]) t.file = join(dir, t.file);
  const args = ffmpegArgs(p, out, { font });
  await new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr?.on('data', (d) => { stderr = (stderr + d).slice(-4000); });
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited with ${code}: ${stderr.trim().split('\n').slice(-3).join(' ')}`))));
  });
  return { out, tiles: p.tiles.length, audios: p.audios.length, seconds: p.totalMs / 1000 };
}

// node compose.mjs <dir> [out]: names from <dir>/names.json when present.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const dir = process.argv[2];
  if (!dir) {
    console.error('usage: node compose.mjs <folder of a room> [out.mp4]');
    process.exit(1);
  }
  const names = await readFile(join(dir, 'names.json'), 'utf8').then(JSON.parse, () => ({}));
  const result = await compose({
    dir, out: process.argv[3] ?? join(dir, 'composite.mp4'), names,
    ffmpeg: process.env.FFMPEG_PATH || 'ffmpeg', ffprobe: process.env.FFPROBE_PATH || 'ffprobe', font: process.env.FONT_FILE || undefined,
  });
  console.log(`${result.out}: ${result.tiles} tiles, ${result.audios} audio tracks, ${result.seconds.toFixed(1)} s`);
}
