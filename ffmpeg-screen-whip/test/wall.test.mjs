import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';

import { AccessToken, decodeToken } from '@purpleume/server';

import { createHandler, MACHINE_GRANTS, OPERATOR_GRANTS, parseMachineKeys, WHIP_URL } from '../app.mjs';
import { Capture, captureArgs, defaultCapture, fetchMachineToken, ffmpegArgs } from '../capture.mjs';

// A made-up secret in the right format: these tests never call purpleUMe.
const SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const signer = new AccessToken({ apiSecret: SECRET });
const KEYS = 'build-01=build key 0123456789,lobby-kiosk=kiosk key 0123456789,short=tooshort';
const OPERATOR = 'operator code 123';

const servers = [];
async function start(maxResolution) {
  const handler = createHandler({ signer, room: 'screen-wall', machines: parseMachineKeys(KEYS), operatorPasscode: OPERATOR, maxResolution });
  const server = createServer(handler).listen(0);
  servers.push(server);
  await new Promise((r) => server.once('listening', r));
  return `http://127.0.0.1:${server.address().port}`;
}
let base;
before(async () => { base = await start('720p'); });
after(() => servers.forEach((s) => s.close()));

const call = (b, path, body, bearer) =>
  fetch(b + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) }, body: JSON.stringify(body ?? {}) });

test('healthz and the wall page answer', async () => {
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
  assert.match(await (await fetch(`${base}/`)).text(), /Screen wall/);
});

test('MACHINE_KEYS keeps machines with long enough keys', () => {
  assert.deepEqual([...parseMachineKeys(KEYS).keys()], ['build-01', 'lobby-kiosk']);
  assert.equal(parseMachineKeys('').size, 0);
});

test('each machine gets a publish-only token for its own identity with its own key', async () => {
  assert.equal((await call(base, '/api/machine-token', { machine: 'build-01' })).status, 401);
  assert.equal((await call(base, '/api/machine-token', { machine: 'build-01' }, 'kiosk key 0123456789')).status, 401);
  assert.equal((await call(base, '/api/machine-token', { machine: 'short' }, 'tooshort')).status, 401);
  const data = await (await call(base, '/api/machine-token', { machine: 'build-01' }, 'build key 0123456789')).json();
  assert.equal(data.whipUrl, WHIP_URL);
  assert.equal(data.height, 720);
  assert.equal(data.bitrate, '1500k');
  const { claims } = decodeToken(data.token);
  assert.equal(claims.room, 'screen-wall');
  assert.equal(claims.sub, 'screen-build-01');
  assert.equal(claims.maxResolution, '720p');
  assert.deepEqual(claims.grants, MACHINE_GRANTS);
});

test('operators watch only, in the same room class', async () => {
  assert.equal((await call(base, '/api/operator-token', { passcode: 'nope' })).status, 401);
  const data = await (await call(base, '/api/operator-token', { passcode: OPERATOR })).json();
  const { claims } = decodeToken(data.token);
  assert.deepEqual(claims.grants, OPERATOR_GRANTS);
  assert.equal(claims.maxResolution, '720p');
  assert.deepEqual(data.machines, ['screen-build-01', 'screen-lobby-kiosk']);
});

test('a 1080p wall sends 1080p pictures at a higher bitrate', async () => {
  const b = await start('1080p');
  const data = await (await call(b, '/api/machine-token', { machine: 'lobby-kiosk' }, 'kiosk key 0123456789')).json();
  assert.equal(decodeToken(data.token).claims.maxResolution, '1080p');
  assert.equal(data.height, 1080);
  assert.equal(data.bitrate, '3000k');
});

test('the capture input follows the operating system', () => {
  assert.equal(defaultCapture('win32'), 'gdigrab');
  assert.equal(defaultCapture('darwin'), 'avfoundation');
  assert.equal(defaultCapture('linux'), 'x11grab');
  assert.match(captureArgs({ capture: 'gdigrab', fps: 10 }).join(' '), /-f gdigrab -framerate 10 .* -i desktop/);
  assert.match(captureArgs({ capture: 'ddagrab', fps: 15 }).join(' '), /ddagrab=output_idx=0:framerate=15.*hwdownload,format=bgra/);
  assert.match(captureArgs({ capture: 'avfoundation', fps: 10 }).join(' '), /-i Capture screen 0:none/);
  assert.match(captureArgs({ capture: 'x11grab', fps: 10, screen: ':1.0' }).join(' '), /-f x11grab .* -i :1\.0/);
  assert.throws(() => captureArgs({ capture: 'kmsgrab', fps: 10 }), /CAPTURE must be/);
});

test('FFmpeg encodes for text: few frames, fitted to the room class, no sound', () => {
  const a = ffmpegArgs({ capture: 'test', fps: 10, height: 1080, bitrate: '3000k', token: 'TOKEN', whipUrl: WHIP_URL });
  const s = a.join(' ');
  assert.equal(a.at(-1), WHIP_URL);
  assert.equal(a[a.indexOf('-authorization') + 1], 'TOKEN');
  assert.match(s, /scale=1920:1080:force_original_aspect_ratio=decrease/);
  assert.match(s, /-r 10 /);
  assert.match(s, /-an/);
  assert.match(s, /-profile:v baseline .* -bf 0 -g 20/);
  assert.match(s, /-b:v 3000k/);
  assert.match(s, /-f whip -pkt_size 1200 -ts_buffer_size 1048576/);
  assert.match(ffmpegArgs({ capture: 'test', fps: 15, height: 720, bitrate: '1500k', token: 'T', whipUrl: WHIP_URL }).join(' '), /scale=1280:720:.* -g 30 /);
});

test('the machine token is asked for with the machine id and key', async () => {
  let seen;
  await fetchMachineToken('https://wall.example.com', 'build-01', 'K', async (url, init) => {
    seen = [String(url), init.headers.authorization, init.body];
    return new Response('{"token":"T"}');
  });
  assert.deepEqual(seen, ['https://wall.example.com/api/machine-token', 'Bearer K', '{"machine":"build-01"}']);
});

test('the capture starts again with a fresh token after a WHIP session that did not come up', async () => {
  const runs = [];
  const spawn = () => {
    const child = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = (sig) => setImmediate(() => child.emit('exit', null, sig));
    runs.push(child);
    if (runs.length === 1) setImmediate(() => { child.stderr.emit('data', 'Could not write header: Network is unreachable\n'); child.emit('exit', 1, null); });
    return child;
  };
  let n = 0;
  const job = new Capture({ getToken: async () => ({ token: `T${++n}` }), buildArgs: () => [], spawn, log: () => {}, quickRetryMs: 1 });
  const done = job.run();
  while (runs.length < 2) await new Promise((r) => setTimeout(r, 2));
  assert.equal(n, 2);
  job.stop();
  await done;
});
