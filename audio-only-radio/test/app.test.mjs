import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { ApiError, decodeToken } from '@purpleume/server';

import { ENCODER, PANEL, WHIP_URL, createApp } from '../app.mjs';

// Made-up values of the right shape: tokens are signed locally, and the REST
// client is replaced.
const apiSecret = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
const studioPasscode = 'correct horse battery';
const sent = [];
let participants = null; // null: the room is not open
const notFound = () => new ApiError({ status: 404, code: 'not_found', message: 'room not found' });
const rest = {
  rooms: {
    sendMessage: async (room, msg) => {
      if (!participants) throw notFound();
      sent.push({ room, ...msg });
    },
  },
  participants: {
    async *listAll() {
      if (!participants) throw notFound();
      yield* participants;
    },
  },
};
let server;
let base;

before(async () => {
  server = createApp({ apiSecret, studioPasscode, room: 'e2e-station', stationName: 'Test FM', rest, limitPerMinute: 10_000, signInLimit: 10_000, listenLimit: 10_000 }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
beforeEach(() => {
  sent.length = 0;
  participants = null;
});

function call(path, { method = 'POST', body, cookie, bearer } = {}) {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  if (bearer) headers.authorization = `Bearer ${bearer}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  return fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}
const claims = async (res) => decodeToken((await res.json()).token).claims;

test('healthz, the player, the studio panel and the browser SDK', async () => {
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
  assert.match(await (await fetch(`${base}/`)).text(), /Listen/);
  assert.match(await (await fetch(`${base}/studio`)).text(), /Studio panel/);
  const sdk = await fetch(`${base}/rtc.js`);
  assert.equal(sdk.status, 200);
  assert.match(sdk.headers.get('content-type'), /javascript/);
  assert.deepEqual(await (await call('/api/station', { method: 'GET' })).json(), { name: 'Test FM', nowPlaying: '' });
});

test('a listener token hears the station, is audio-only, and cannot publish', async () => {
  const res = await call('/api/listen');
  assert.equal(res.status, 200);
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const c = await claims(res);
  assert.equal(c.room, 'e2e-station');
  assert.equal(c.maxResolution, 'audio');
  assert.match(c.sub, /^listener-[0-9a-f-]{36}$/);
  assert.deepEqual(c.grants, { publish: false, subscribe: true, message: true });
  assert.ok(c.exp - c.iat <= 600);
  // getToken after a reconnect: the same identity again.
  assert.equal((await claims(await call('/api/listen', { cookie }))).sub, c.sub);
  // A forged cookie gets a new identity.
  const forged = await claims(await call('/api/listen', { cookie: `radio-listener=${c.sub.replace(/.$/, (last) => ('ABCD'.includes(last) ? 'w' : 'A'))}.xyz` }));
  assert.notEqual(forged.sub, c.sub);
});

test('studio routes need the panel cookie or the passcode as a bearer token', async () => {
  for (const path of ['/api/studio/whip', '/api/studio/token', '/api/studio/nowplaying']) {
    assert.equal((await call(path)).status, 401, path);
    assert.equal((await call(path, { bearer: 'not the passcode' })).status, 401, path);
  }
  assert.equal((await call('/api/studio/listeners', { method: 'GET' })).status, 401);
  assert.equal((await call('/api/studio/session', { body: { passcode: 'wrong passcode!' } })).status, 401);
  const res = await call('/api/studio/session', { body: { passcode: studioPasscode } });
  assert.equal(res.status, 200);
  const cookie = res.headers.get('set-cookie').split(';')[0];
  assert.match(res.headers.get('set-cookie'), /HttpOnly/i);
  assert.equal((await call('/api/studio/token', { cookie })).status, 200);
  assert.equal((await call('/api/studio/token', { cookie: 'radio-studio=9999999999.forged' })).status, 401);
});

test('the WHIP token publishes one audio track, audio-only, and the panel token only reads messages', async () => {
  const whip = await call('/api/studio/whip', { bearer: studioPasscode });
  const body = await whip.json();
  assert.equal(body.whipUrl, WHIP_URL);
  const e = decodeToken(body.token).claims;
  assert.equal(e.sub, ENCODER);
  assert.equal(e.room, 'e2e-station');
  assert.equal(e.maxResolution, 'audio');
  assert.deepEqual(e.grants, { publish: true, subscribe: false, sources: ['microphone'], message: false });
  const p = await claims(await call('/api/studio/token', { bearer: studioPasscode }));
  assert.equal(p.sub, PANEL);
  assert.equal(p.maxResolution, 'audio');
  assert.deepEqual(p.grants, { publish: false, subscribe: false, message: true });
});

test('now playing goes to the room, and to new listeners when the room is not open', async () => {
  const closed = await (await call('/api/studio/nowplaying', { bearer: studioPasscode, body: { title: 'Track\u0000 One' } })).json();
  assert.deepEqual(closed, { nowPlaying: 'Track One', sent: false });
  assert.equal((await (await call('/api/listen')).json()).nowPlaying, 'Track One');
  participants = [];
  const open = await (await call('/api/studio/nowplaying', { bearer: studioPasscode, body: { title: 'Track Two' } })).json();
  assert.equal(open.sent, true);
  assert.deepEqual(sent, [{ room: 'e2e-station', topic: 'nowplaying', payload: JSON.stringify({ title: 'Track Two' }) }]);
});

test('the listener count and on-air state come from the room participants', async () => {
  assert.deepEqual(await (await call('/api/studio/listeners', { method: 'GET', bearer: studioPasscode })).json(), { listeners: 0, onAir: false });
  participants = [{ identity: ENCODER }, { identity: PANEL }, { identity: 'listener-1' }, { identity: 'listener-2' }];
  assert.deepEqual(await (await call('/api/studio/listeners', { method: 'GET', bearer: studioPasscode })).json(), { listeners: 2, onAir: true });
});

test('wrong bearer passcodes are limited', async () => {
  const strict = createApp({ apiSecret, studioPasscode, rest, signInLimit: 3 }).listen(0);
  await new Promise((r) => strict.once('listening', r));
  const url = `http://127.0.0.1:${strict.address().port}/api/studio/whip`;
  const statuses = [];
  for (let i = 0; i < 5; i++) statuses.push((await fetch(url, { method: 'POST', headers: { authorization: 'Bearer guess' } })).status);
  assert.deepEqual(statuses, [401, 401, 401, 429, 429]);
  strict.close();
});

test('without the secrets the API says what to set', async () => {
  const bare = createApp({ apiSecret: '', studioPasscode: 'short' }).listen(0);
  await new Promise((r) => bare.once('listening', r));
  const res = await fetch(`http://127.0.0.1:${bare.address().port}/api/listen`, { method: 'POST' });
  assert.equal(res.status, 500);
  assert.match((await res.json()).error, /PURPLEUME_API_SECRET/);
  bare.close();
});
