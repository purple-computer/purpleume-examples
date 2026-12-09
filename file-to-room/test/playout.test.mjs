import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createServer } from 'node:http';

import { AccessToken, decodeToken } from '@purpleume/server';

import { createHandler, resolveSource, VIEWER_GRANTS } from '../app.mjs';
import { ffmpegArgs, PLAYOUT_GRANTS, PLAYOUT_IDENTITY, playoutTtl, Playouts, TEST_PATTERN, WHIP_URL } from '../playout.mjs';

// A made-up secret in the right format: these tests never call purpleUMe.
const SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const signer = new AccessToken({ apiSecret: SECRET });

/** A stand-in for FFmpeg: records its arguments, exits when told to. */
function fakeSpawn() {
  const runs = [];
  const spawn = (cmd, args) => {
    const child = new EventEmitter();
    child.stderr = new EventEmitter();
    child.killed = [];
    child.kill = (sig) => {
      child.killed.push(sig);
      setImmediate(() => child.emit('exit', null, sig));
    };
    runs.push({ cmd, args, child });
    return child;
  };
  return { spawn, runs };
}

function fakeClient() {
  const calls = { messages: [], removed: [] };
  return {
    calls,
    rooms: { sendMessage: async (room, m) => { calls.messages.push([room, JSON.parse(m.payload).state, m.topic]); } },
    participants: { remove: async (room, identity) => { calls.removed.push([room, identity]); } },
  };
}

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

test('FFmpeg gets the encoder settings of the WHIP docs', () => {
  const a = ffmpegArgs({ input: '/media/talk.mp4', loop: false, token: 'TOKEN' });
  const s = a.join(' ');
  assert.equal(a[a.length - 1], WHIP_URL);
  assert.equal(a[a.indexOf('-authorization') + 1], 'TOKEN');
  assert.equal(a[a.indexOf('-f', a.indexOf('-c:a')) + 1], 'whip');
  assert.match(s, /-re -i \/media\/talk\.mp4/);
  assert.match(s, /-c:v libx264 -profile:v baseline/);
  assert.match(s, /-bf 0 -g 60/);
  assert.match(s, /-c:a libopus -ar 48000 -ac 2/);
  assert.match(s, /-f whip -ts_buffer_size 1048576 -pkt_size 1200 -authorization TOKEN /);
  assert.ok(!a.includes('-stream_loop'));
  assert.match(ffmpegArgs({ input: '/media/intro.mp4', loop: true, token: 'T' }).join(' '), /-re -stream_loop -1 -i \/media\/intro\.mp4/);
  assert.match(ffmpegArgs({ input: TEST_PATTERN, loop: false, token: 'T' }).join(' '), /lavfi -i testsrc2/);
});

test('the playout token outlives the file by an hour, at most a day', () => {
  assert.equal(playoutTtl(600, false), 4200);
  assert.equal(playoutTtl(90_000, false), 86_400);
  assert.equal(playoutTtl(600, true), 86_400);
  assert.equal(playoutTtl(Number.NaN, false), 86_400);
});

test('start mints a publish-only token and announces playing; the end announces ended', async () => {
  const { spawn, runs } = fakeSpawn();
  const client = fakeClient();
  const p = new Playouts({ signer, client, spawn, probe: async () => 120, announceAfterMs: 1, log: () => {} });
  await p.start({ room: 'lobby', input: '/media/talk.mp4', title: 'talk.mp4', loop: false });
  const token = runs[0].args[runs[0].args.indexOf('-authorization') + 1];
  const { claims } = decodeToken(token);
  assert.equal(claims.room, 'lobby');
  assert.equal(claims.sub, PLAYOUT_IDENTITY);
  assert.equal(claims.name, 'talk.mp4');
  assert.equal(claims.exp - claims.iat, 120 + 3600);
  assert.deepEqual(claims.grants, PLAYOUT_GRANTS);
  await tick();
  assert.equal(p.status()[0].state, 'playing');
  runs[0].child.emit('exit', 0, null); // the file ended
  await tick();
  assert.deepEqual(client.calls.messages, [['lobby', 'playing', 'playout'], ['lobby', 'ended', 'playout']]);
  assert.deepEqual(client.calls.removed, []);
});

test('stop sends SIGINT so FFmpeg ends the WHIP session', async () => {
  const { spawn, runs } = fakeSpawn();
  const client = fakeClient();
  const p = new Playouts({ signer, client, spawn, probe: async () => 60, announceAfterMs: 1, log: () => {} });
  await p.start({ room: 'lobby', input: TEST_PATTERN, title: TEST_PATTERN, loop: false });
  assert.equal(await p.stop('lobby'), true);
  assert.deepEqual(runs[0].child.killed, ['SIGINT']);
  assert.equal(p.status()[0].state, 'ended');
  assert.deepEqual(client.calls.removed, []);
  assert.equal(await p.stop('lobby'), false);
});

test('a failing FFmpeg is taken out of the room', async () => {
  const { spawn, runs } = fakeSpawn();
  const client = fakeClient();
  const p = new Playouts({ signer, client, spawn, probe: async () => 60, announceAfterMs: 1000, log: () => {} });
  await p.start({ room: 'lobby', input: '/media/x.mp4', title: 'x.mp4', loop: false });
  runs[0].child.stderr.emit('data', 'Error: 401 unauthorized\n');
  runs[0].child.emit('exit', 1, null);
  await tick();
  assert.equal(p.status()[0].state, 'failed');
  assert.match(p.status()[0].error, /401/);
  assert.deepEqual(client.calls.removed, [['lobby', PLAYOUT_IDENTITY]]);
});

test('starting again stops what plays first (restart from the beginning)', async () => {
  const { spawn, runs } = fakeSpawn();
  const p = new Playouts({ signer, client: fakeClient(), spawn, probe: async () => 60, announceAfterMs: 1, log: () => {} });
  await p.start({ room: 'lobby', input: TEST_PATTERN, title: TEST_PATTERN, loop: false });
  await p.start({ room: 'lobby', input: TEST_PATTERN, title: TEST_PATTERN, loop: false });
  assert.deepEqual(runs[0].child.killed, ['SIGINT']);
  assert.equal(runs.length, 2);
});

test('only files directly in the media folder can be played', () => {
  assert.equal(resolveSource('/srv/media', TEST_PATTERN), TEST_PATTERN);
  assert.ok(resolveSource('/srv/media', 'talk.mp4').endsWith('talk.mp4'));
  assert.equal(resolveSource('/srv/media', '../secret.mp4'), null);
  assert.equal(resolveSource('/srv/media', 'sub/x.mp4'), null);
  assert.equal(resolveSource('/srv/media', 'notes.txt'), null);
});

// The HTTP side.
const media = mkdtempSync(join(tmpdir(), 'file-to-room-'));
writeFileSync(join(media, 'talk.mp4'), '');
const started = [];
const playouts = { status: () => [], start: async (o) => { started.push(o); return { room: o.room, state: 'starting' }; }, stop: async () => true };
let server;
let base;
before(async () => {
  const handler = createHandler({ playouts, signer, apiSecret: SECRET, hostPasscode: 'host passcode 123', viewerPasscode: 'viewer passcode 456', rooms: ['lobby'], mediaDir: media });
  server = createServer(handler).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const call = (method, path, body, passcode) =>
  fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(passcode ? { authorization: `Bearer ${passcode}` } : {}) }, body: body ? JSON.stringify(body) : undefined });

test('healthz answers 200', async () => {
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
});

test('the host API needs the host passcode', async () => {
  assert.equal((await call('GET', '/api/library')).status, 401);
  assert.equal((await call('GET', '/api/library', null, 'viewer passcode 456')).status, 401);
  const lib = await (await call('GET', '/api/library', null, 'host passcode 123')).json();
  assert.deepEqual(lib, { rooms: ['lobby'], sources: [TEST_PATTERN, 'talk.mp4'] });
});

test('start checks the room and the source', async () => {
  const host = 'host passcode 123';
  assert.equal((await call('POST', '/api/playout/start', { room: 'other', source: 'talk.mp4' }, host)).status, 403);
  assert.equal((await call('POST', '/api/playout/start', { room: 'lobby', source: '../etc/passwd.mp4' }, host)).status, 400);
  assert.equal((await call('POST', '/api/playout/start', { room: 'lobby', source: 'missing.mp4' }, host)).status, 400);
  assert.equal((await call('POST', '/api/playout/start', { room: 'lobby', source: 'talk.mp4', loop: true }, host)).status, 200);
  assert.equal(started.at(-1).loop, true);
  assert.ok(started.at(-1).input.endsWith('talk.mp4'));
});

test('viewers get a watch-only token with the viewer passcode, and keep their identity', async () => {
  assert.equal((await call('POST', '/api/viewer-token', { room: 'lobby', passcode: 'nope' })).status, 401);
  assert.equal((await call('POST', '/api/viewer-token', { room: 'other', passcode: 'viewer passcode 456' })).status, 403);
  const first = await (await call('POST', '/api/viewer-token', { room: 'lobby', name: 'Ada', passcode: 'viewer passcode 456' })).json();
  const a = decodeToken(first.token).claims;
  assert.deepEqual(a.grants, VIEWER_GRANTS);
  assert.match(a.sub, /^viewer-[0-9a-f]{12}$/);
  const again = await (await call('POST', '/api/viewer-token', { room: 'lobby', passcode: 'viewer passcode 456', seat: first.seat })).json();
  assert.equal(decodeToken(again.token).claims.sub, a.sub);
  assert.equal((await call('POST', '/api/viewer-token', { room: 'lobby', passcode: 'viewer passcode 456', seat: 'viewer-000000000000.forged' })).status, 400);
});

test('a WHIP session that does not come up is tried again', async () => {
  const { spawn, runs } = fakeSpawn();
  const client = fakeClient();
  const p = new Playouts({ signer, client, spawn, probe: async () => 60, announceAfterMs: 1000, connectAttempts: 3, retryDelayMs: 1, log: () => {} });
  await p.start({ room: 'lobby', input: '/media/x.mp4', title: 'x.mp4', loop: false });
  runs[0].child.stderr.emit('data', '[out#0/whip] Could not write header (incorrect codec parameters ?): Network is unreachable\n');
  runs[0].child.emit('exit', 1, null);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(runs.length, 2);
  assert.equal(p.status()[0].state, 'starting');
  assert.deepEqual(client.calls.removed, []);
  await p.stop('lobby');
  assert.deepEqual(runs[1].child.killed, ['SIGINT']);
  assert.equal(p.status()[0].state, 'ended');
});

test('after the last connect attempt the playout fails', async () => {
  const { spawn, runs } = fakeSpawn();
  const client = fakeClient();
  const p = new Playouts({ signer, client, spawn, probe: async () => 60, announceAfterMs: 1000, connectAttempts: 2, retryDelayMs: 1, log: () => {} });
  await p.start({ room: 'lobby', input: '/media/x.mp4', title: 'x.mp4', loop: false });
  for (let i = 0; i < 2; i++) {
    await new Promise((r) => setTimeout(r, 10));
    runs[i].child.stderr.emit('data', 'Could not write header: Input/output error\n');
    runs[i].child.emit('exit', 1, null);
  }
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(runs.length, 2);
  assert.equal(p.status()[0].state, 'failed');
  assert.deepEqual(client.calls.removed, [['lobby', PLAYOUT_IDENTITY]]);
});

test('stopping between two connect attempts starts nothing more', async () => {
  const { spawn, runs } = fakeSpawn();
  const p = new Playouts({ signer, client: fakeClient(), spawn, probe: async () => 60, announceAfterMs: 1000, retryDelayMs: 20, log: () => {} });
  await p.start({ room: 'lobby', input: '/media/x.mp4', title: 'x.mp4', loop: false });
  runs[0].child.stderr.emit('data', 'Could not write header\n');
  runs[0].child.emit('exit', 1, null);
  assert.equal(await p.stop('lobby'), true);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(runs.length, 1);
  assert.equal(p.status()[0].state, 'ended');
});
