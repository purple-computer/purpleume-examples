import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';

import { TEST_TONE, checkFfmpeg, ffmpegArgs, runStudio, splitArgs } from '../studio.mjs';

test('FFmpeg arguments: Opus stereo 48 kHz for music, no video, whip with small packets', () => {
  const args = ffmpegArgs({ token: 'TOKEN', whipUrl: 'https://global.rtc.purpleume.com/whip' });
  const s = args.join(' ');
  assert.ok(s.includes(TEST_TONE));
  assert.ok(s.includes('-vn -c:a libopus -application audio -ar 48000 -ac 2 -b:a 128k'));
  assert.ok(s.endsWith('-f whip -pkt_size 1200 -ts_buffer_size 1048576 -authorization TOKEN https://global.rtc.purpleume.com/whip'));
});

test('input arguments keep quoted device names together', () => {
  assert.deepEqual(splitArgs('-f dshow -i audio="Line In (USB Audio)"'), ['-f', 'dshow', '-i', 'audio=Line In (USB Audio)']);
  assert.deepEqual(splitArgs('-f pulse -i default'), ['-f', 'pulse', '-i', 'default']);
});

test('FFmpeg must be 8.1 or later with the whip muxer', () => {
  const whip = ' E whip            WHIP muxer\n';
  assert.equal(checkFfmpeg('ffmpeg version n8.1.4 Copyright', whip), null);
  assert.equal(checkFfmpeg('ffmpeg version 9.0 Copyright', whip), null);
  assert.match(checkFfmpeg('ffmpeg version 8.0.1 Copyright', whip), /too old/);
  assert.match(checkFfmpeg('ffmpeg version 7.1 Copyright', whip), /too old/);
  assert.match(checkFfmpeg('ffmpeg version 8.1 Copyright', ' E webm\n'), /no whip/);
  assert.match(checkFfmpeg('', ''), /could not read/);
});

/** A fake FFmpeg that exits with `code` after `ms`. */
function fakeSpawn(runs) {
  const calls = [];
  const spawn = (cmd, args) => {
    const child = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => child.emit('exit', 255);
    const { code, ms, stderr = '' } = runs[calls.length] ?? { code: 1, ms: 1, stderr: 'Could not write header' };
    calls.push(args);
    setTimeout(() => {
      if (stderr) child.stderr.emit('data', stderr);
      child.emit('exit', code);
    }, ms);
    return child;
  };
  return { spawn, calls };
}

const station = () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url: String(url), auth: init.headers.authorization });
    return new Response(JSON.stringify({ token: `T${seen.length}`, whipUrl: 'https://whip.example' }), { status: 200 });
  };
  return { fetchImpl, seen };
};

test('a session that does not come up is tried again with a new token, up to 5 times', async () => {
  const { spawn, calls } = fakeSpawn([]);
  const { fetchImpl, seen } = station();
  await assert.rejects(runStudio({ stationUrl: 'http://radio.test', passcode: 'pw', spawn, fetchImpl, log: () => {}, retryDelayMs: 1 }), /failed 5 times/);
  assert.equal(calls.length, 5);
  assert.deepEqual(seen.map((s) => s.auth), Array(5).fill('Bearer pw'));
  assert.equal(seen[0].url, 'http://radio.test/api/studio/whip');
  assert.deepEqual(calls.map((a) => a.at(-2)), ['T1', 'T2', 'T3', 'T4', 'T5']);
});

test('after a session that was on air, a drop starts a new session at once', async () => {
  const ac = new AbortController();
  const { spawn, calls } = fakeSpawn([{ code: 1, ms: 30 }, { code: 1, ms: 1 }, { code: 0, ms: 5 }]);
  const { fetchImpl } = station();
  const log = (line) => { if (calls.length === 3) ac.abort(); };
  await runStudio({ stationUrl: 'http://radio.test', passcode: 'pw', spawn, fetchImpl, log, upAfterMs: 20, retryDelayMs: 1, signal: ac.signal });
  assert.equal(calls.length, 3);
});

test('the station refusing the passcode stops the studio', async () => {
  const fetchImpl = async () => new Response(JSON.stringify({ error: 'sign in first' }), { status: 401 });
  await assert.rejects(runStudio({ stationUrl: 'http://radio.test', passcode: 'x', fetchImpl, log: () => {} }), /401: sign in first/);
});
