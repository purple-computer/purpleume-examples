// The studio sender: asks the station's server for a WHIP token and runs
// FFmpeg, which encodes the mixer's input to Opus and publishes it into the
// room. Run it on the studio computer:
//
//   STATION_URL=https://radio.example.com STUDIO_PASSCODE=... node studio.mjs
//
// FFMPEG_INPUT is FFmpeg's input arguments (the default is a test tone), for
// example "-f pulse -i default" (Linux), "-f avfoundation -i :0" (macOS) or
// "-f dshow -i audio=Line In (USB Audio)" (Windows; split at spaces outside
// quotes). FFmpeg 8.1 or later with the whip muxer is required.
import { execFile, spawn as nodeSpawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const TEST_TONE = '-re -f lavfi -i sine=frequency=440:sample_rate=48000';

/** FFmpeg's arguments for one WHIP session. */
export function ffmpegArgs({ input = TEST_TONE, bitrate = '128k', token, whipUrl }) {
  return [
    '-hide_banner', '-nostdin', '-loglevel', 'warning',
    ...splitArgs(input),
    '-vn',
    // Opus for music: stereo, 48 kHz, the "audio" application rather than "voip".
    '-c:a', 'libopus', '-application', 'audio', '-ar', '48000', '-ac', '2', '-b:a', bitrate,
    // RTP payloads of at most 1200 bytes, as the WHIP docs ask. The larger
    // send buffer keeps FFmpeg 8.1's whip from stopping with "UDP send blocked".
    '-f', 'whip', '-pkt_size', '1200', '-ts_buffer_size', '1048576', '-authorization', token, whipUrl,
  ];
}

/** Splits at spaces, keeping "quoted parts" together. */
export function splitArgs(text) {
  return (text.match(/(?:[^\s"]+|"[^"]*")+/g) ?? []).map((a) => a.replace(/"/g, ''));
}

/** Null when `ffmpeg -version` and `-muxers` show 8.1 or later with whip; otherwise what is wrong. */
export function checkFfmpeg(versionText, muxersText) {
  const m = versionText.match(/ffmpeg version n?(\d+)\.(\d+)/);
  if (!m) return 'could not read the FFmpeg version';
  const [major, minor] = [Number(m[1]), Number(m[2])];
  // 8.0.x makes DTLS certificates the media servers refuse about half the time.
  if (major < 8 || (major === 8 && minor < 1)) return `FFmpeg ${major}.${minor} is too old: use 8.1 or later`;
  if (!/^\s*E\s+whip\b/m.test(muxersText)) return 'this FFmpeg has no whip muxer: build it with --enable-openssl';
  return null;
}

/**
 * Keeps the station on air: fetch a token, run FFmpeg, and when it exits,
 * start a new session. A session that never came up is tried again a few
 * times: FFmpeg uses only the first ICE candidate of the WHIP answer, and when
 * that one is TCP or an address family this computer cannot reach, the next
 * session usually gets a usable one.
 */
export async function runStudio({ stationUrl, passcode, input, bitrate, ffmpeg = 'ffmpeg', spawn = nodeSpawn, fetchImpl = fetch, log = console.log, attempts = 5, retryDelayMs = 2_000, upAfterMs = 10_000, signal }) {
  let failures = 0;
  while (!signal?.aborted) {
    const res = await fetchImpl(new URL('/api/studio/whip', stationUrl), { method: 'POST', headers: { authorization: `Bearer ${passcode}` } });
    if (!res.ok) throw new Error(`the station answered ${res.status}: ${(await res.json().catch(() => ({}))).error ?? ''}`);
    const { token, whipUrl } = await res.json();
    const started = Date.now();
    const { code, stderr } = await new Promise((resolve) => {
      const child = spawn(ffmpeg, ffmpegArgs({ input, bitrate, token, whipUrl }), { stdio: ['ignore', 'inherit', 'pipe'] });
      let err = '';
      child.stderr.on('data', (d) => {
        err = (err + d).slice(-4000);
        process.stderr.write(d);
      });
      // FFmpeg ends its WHIP session (DELETE) on SIGINT.
      const stop = () => child.kill('SIGINT');
      signal?.addEventListener('abort', stop, { once: true });
      child.on('error', (e) => resolve({ code: -1, stderr: e.message }));
      child.on('exit', (c) => {
        signal?.removeEventListener('abort', stop);
        resolve({ code: c, stderr: err });
      });
      log('studio: sending');
    });
    if (signal?.aborted) break;
    // A session that ran for a while was on air: start again at once.
    failures = Date.now() - started > upAfterMs ? 0 : failures + 1;
    if (failures >= attempts) throw new Error(`FFmpeg failed ${attempts} times in a row (exit ${code}): ${stderr.trim().split('\n').slice(-2).join(' ')}`);
    log(`studio: FFmpeg exited (${code}), starting a new session${failures ? ` (attempt ${failures + 1} of ${attempts})` : ''}`);
    await new Promise((r) => setTimeout(r, failures ? retryDelayMs : 500));
  }
}

function run(cmd, args) {
  return new Promise((resolve) => execFile(cmd, args, (err, stdout) => resolve(err ? '' : stdout)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { STATION_URL, STUDIO_PASSCODE, FFMPEG_INPUT, AUDIO_BITRATE } = process.env;
  const ffmpeg = process.env.FFMPEG || 'ffmpeg';
  if (!STATION_URL || !STUDIO_PASSCODE) {
    console.error('Set STATION_URL and STUDIO_PASSCODE (see .env.example).');
    process.exit(1);
  }
  const problem = checkFfmpeg(await run(ffmpeg, ['-hide_banner', '-version']), await run(ffmpeg, ['-hide_banner', '-muxers']));
  if (problem) {
    console.error(`${ffmpeg}: ${problem}`);
    process.exit(1);
  }
  const ac = new AbortController();
  process.on('SIGINT', () => ac.abort());
  process.on('SIGTERM', () => ac.abort());
  try {
    await runStudio({ stationUrl: STATION_URL, passcode: STUDIO_PASSCODE, input: FFMPEG_INPUT || TEST_TONE, bitrate: AUDIO_BITRATE || '128k', ffmpeg, signal: ac.signal });
    console.log('studio: stopped');
  } catch (err) {
    console.error(`studio: ${err.message}`);
    process.exit(1);
  }
}
