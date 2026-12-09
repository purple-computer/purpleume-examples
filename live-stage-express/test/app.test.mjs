import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { ApiError, decodeToken } from '@purpleume/server';

import { createApp, viewerIdOf, WHIP_SERVER } from '../app.mjs';
import { StageStore } from '../store.mjs';

// A made-up secret in the right format: these tests never call purpleUMe.
const apiSecret = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const hostPasscode = 'correct horse battery';

// The REST client, replaced: the calls are recorded instead of sent.
const removed = [];
let removeError = null;
const rest = {
  participants: {
    remove: async (room, identity, params) => {
      removed.push([room, identity, params]);
      if (removeError) throw removeError;
    },
  },
};

let servers = [];
async function start(config) {
  const server = createApp({ apiSecret, hostPasscode, rest, store: new StageStore(), limitScale: 100, ...config }).listen(0);
  await new Promise((r) => server.once('listening', r));
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}`;
}
let base;
before(async () => {
  base = await start({});
});
after(() => servers.forEach((s) => s.close()));
beforeEach(() => {
  removed.length = 0;
  removeError = null;
});

const post = (path, cookie, body, b = base) =>
  fetch(b + path, {
    method: 'POST',
    headers: { ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const claims = (token) => decodeToken(token).claims;
const cookieOf = (res) => res.headers.get('set-cookie').split(';')[0];

async function viewer(name = 'Ada') {
  const res = await post('/api/join', null, { name });
  assert.equal(res.status, 200);
  const body = await res.json();
  return { cookie: cookieOf(res), ...body, id: claims(body.token).sub };
}

async function host(b = base) {
  const res = await post('/api/host/sign-in', null, { passcode: hostPasscode }, b);
  assert.equal(res.status, 204);
  return cookieOf(res);
}

test('healthz, the pages and the browser SDK', async () => {
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
  assert.match(await (await fetch(`${base}/`)).text(), /Live stage/);
  assert.match(await (await fetch(`${base}/host`)).text(), /Host passcode/);
  const sdk = await fetch(`${base}/rtc.js`);
  assert.equal(sdk.status, 200);
  assert.match(sdk.headers.get('content-type'), /javascript/);
});

test('a viewer gets a view-only token for the room, chosen by the server', async () => {
  const v = await viewer('  Ada\u0007  Lovelace ');
  assert.equal(v.state, 'audience');
  const c = claims(v.token);
  assert.equal(c.room, 'live-stage');
  assert.match(c.sub, /^v-[0-9a-f]{32}$/);
  assert.equal(c.name, 'Ada Lovelace');
  assert.deepEqual(c.grants, { publish: false, subscribe: true, sources: [], message: false });
  assert.equal(c.moderation, undefined);
  assert.ok(c.exp - c.iat <= 600);
});

test('the identity is an HMAC of the cookie value: seeing it does not let anyone act as the viewer', async () => {
  const v = await viewer();
  const value = v.cookie.split('=')[1];
  assert.match(value, /^c-[0-9a-f-]{36}$/);
  // Everyone in the room sees the identity; it is not the cookie value.
  assert.equal(v.id, viewerIdOf(apiSecret, value));
  assert.ok(!v.id.includes(value.slice(2)));
  // With another API key secret, the same cookie value gives another id.
  assert.notEqual(viewerIdOf(apiSecret.replace(/.$/, (last) => ('ABCD'.includes(last) ? 'w' : 'A')), value), v.id);
  // Someone who puts the identity they saw into their own cookie is not that viewer.
  for (const forged of [v.id, `c-${v.id.slice(2)}`.slice(0, 38)]) {
    assert.equal((await post('/api/me', `live-stage-viewer=${forged}`)).status, 404, forged);
  }
  const other = await post('/api/join', `live-stage-viewer=${v.id}`, {});
  assert.notEqual(claims((await other.json()).token).sub, v.id);
  // The same cookie gives the same identity on the next request.
  assert.equal(claims((await (await post('/api/token', v.cookie)).json()).token).sub, v.id);
});

test('the room can be set (ROOM_NAME)', async () => {
  const b = await start({ room: 'e2e-room' });
  const res = await post('/api/join', null, {}, b);
  assert.equal(claims((await res.json()).token).room, 'e2e-room');
});

test('token, hand and me need the viewer cookie', async () => {
  for (const path of ['/api/token', '/api/hand', '/api/me']) assert.equal((await post(path)).status, 404, path);
  assert.equal((await post('/api/token', 'live-stage-viewer=v-not-valid')).status, 404);
});

test('raise hand, bring on stage: a publishing, moderated token with a stage identity', async () => {
  const v = await viewer();
  assert.equal((await (await post('/api/hand', v.cookie, { raised: true })).json()).state, 'raised');
  const h = await host();
  const list = await (await post('/api/host/stage', h)).json();
  assert.deepEqual(list.hands.map((p) => p.id), [v.id]);

  assert.equal((await post('/api/host/bring', h, { viewer: v.id })).status, 204);
  assert.equal((await (await post('/api/me', v.cookie)).json()).state, 'stage');
  const t = await (await post('/api/token', v.cookie)).json();
  const c = claims(t.token);
  assert.equal(t.state, 'stage');
  assert.match(c.sub, new RegExp(`^${v.id}\\.stage-[0-9a-f]{8}$`));
  assert.deepEqual(c.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false });
  assert.equal(c.moderation, true);

  // Send back: out of the store, removed and banned from the room.
  assert.equal((await post('/api/host/send-back', h, { viewer: v.id })).status, 204);
  assert.deepEqual(removed, [['live-stage', c.sub, { ban: true }]]);
  const again = await (await post('/api/token', v.cookie)).json();
  assert.equal(again.state, 'audience');
  assert.equal(claims(again.token).sub, v.id);
});

test('bring refuses a lowered hand and a full stage', async () => {
  const h = await host();
  const v = await viewer();
  assert.equal((await post('/api/host/bring', h, { viewer: v.id })).status, 409);
  assert.equal((await post('/api/host/bring', h, { viewer: 'host' })).status, 400);
  const b = await start({});
  const h2 = await host(b);
  const ids = [];
  for (let i = 0; i < 4; i++) {
    const res = await post('/api/join', null, {}, b);
    const cookie = cookieOf(res);
    await post('/api/hand', cookie, { raised: true }, b);
    ids.push(claims((await res.json()).token).sub);
  }
  for (const id of ids.slice(0, 3)) assert.equal((await post('/api/host/bring', h2, { viewer: id }, b)).status, 204);
  const full = await post('/api/host/bring', h2, { viewer: ids[3] }, b);
  assert.equal(full.status, 409);
  assert.equal((await full.json()).error, 'the stage is full');
});

test('a guest can leave the stage; not_found from the REST API is fine', async () => {
  const v = await viewer();
  await post('/api/hand', v.cookie, { raised: true });
  await post('/api/host/bring', await host(), { viewer: v.id });
  removeError = new ApiError({ status: 404, code: 'not_found', message: 'participant not found' });
  assert.equal((await post('/api/leave-stage', v.cookie)).status, 204);
  assert.equal(removed.length, 1);
  assert.equal((await (await post('/api/me', v.cookie)).json()).state, 'audience');
});

test('host routes need the host cookie; a forged one does not work', async () => {
  for (const path of ['/api/host/token', '/api/host/whip', '/api/host/stage', '/api/host/bring', '/api/host/send-back']) {
    assert.equal((await post(path)).status, 401, path);
    assert.equal((await post(path, `live-stage-host=${Math.floor(Date.now() / 1000) + 3600}.forged`)).status, 401, path);
  }
  assert.equal((await post('/api/host/sign-in', null, { passcode: 'wrong passcode!!' })).status, 401);
});

test('the host token publishes, moderated; the WHIP token is the studio for 4 hours', async () => {
  const h = await host();
  const t = claims((await (await post('/api/host/token', h)).json()).token);
  assert.equal(t.sub, 'host');
  assert.equal(t.moderation, true);
  assert.equal(t.grants.publish, true);
  const whip = await (await post('/api/host/whip', h)).json();
  assert.equal(whip.server, WHIP_SERVER);
  const w = claims(whip.token);
  assert.equal(w.sub, 'studio');
  assert.equal(w.exp - w.iat, 4 * 3600);
  assert.equal(w.grants.subscribe, false);
  assert.equal(w.moderation, true);
});

test('sign-out clears the cookie', async () => {
  const res = await post('/api/host/sign-out', await host());
  assert.equal(res.status, 204);
  assert.match(res.headers.get('set-cookie'), /live-stage-host=;/);
});

test('request limits: per viewer, and 10 sign-in attempts per 10 minutes', async () => {
  const b = await start({ limitScale: 1 });
  const res = await post('/api/join', null, {}, b);
  const cookie = cookieOf(res);
  let last;
  for (let i = 0; i < 21; i++) last = await post('/api/hand', cookie, { raised: false }, b);
  assert.equal(last.status, 429);
  for (let i = 0; i < 10; i++) await post('/api/host/sign-in', null, { passcode: 'nope nope nope' }, b);
  assert.equal((await post('/api/host/sign-in', null, { passcode: hostPasscode }, b)).status, 429);
});

test('missing settings answer 500 with what to set', async () => {
  const noSecret = await start({ apiSecret: '', rest });
  assert.match((await (await post('/api/join', null, {}, noSecret)).json()).error, /PURPLEUME_API_SECRET/);
  const short = await start({ hostPasscode: 'short' });
  assert.match((await (await post('/api/host/sign-in', null, { passcode: 'short' }, short)).json()).error, /at least 12/);
});
