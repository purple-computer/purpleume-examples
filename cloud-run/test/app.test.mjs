import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';

import { decodeToken, signWebhook } from '@purpleume/server';

import { createApp } from '../app.mjs';
import { memoryStore } from './memory-store.mjs';

// A well-formed API key secret from the SDK test vectors. It belongs to no project.
const API_SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const WEBHOOK_SECRET = 'whsec_test_cloud_run';
const ORIGIN = 'https://app.example.com';

// Stand-ins for the Firebase and Cloud Scheduler checks: the "ID token" is the uid.
const verifyUser = async (t) => {
  if (!t.startsWith('uid-')) throw new Error('bad token');
  return { uid: t, name: `Name of ${t}` };
};
const verifyScheduler = async (t) => {
  if (t !== 'scheduler') throw new Error('bad token');
};

let store, server, base, apiEvents, quiet;
before(async () => {
  store = memoryStore({ 'math-101': { members: ['uid-student'], hosts: ['uid-teacher'] } });
  apiEvents = [];
  const client = { events: { listAll: async function* ({ since }) { for (const e of apiEvents) if (e.created * 1000 >= Date.parse(since)) yield e; } } };
  quiet = { info() {}, warn() {}, error() {} };
  const app = createApp({ apiSecret: API_SECRET, webhookSecret: WEBHOOK_SECRET, verifyUser, verifyScheduler, store, client, allowedOrigin: ORIGIN, log: quiet });
  server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const post = (path, body, headers = {}) =>
  fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });

function event(id, type, created = Math.floor(Date.now() / 1000), extra = {}) {
  return { id, type, created, region: 'global', project: 'prj_1', data: { room: { name: 'math-101', sid: 'rm_1' }, participant: { sid: 'pa_1', identity: 'uid-student' }, ...extra } };
}
const deliver = (text, secret = WEBHOOK_SECRET) => post('/webhooks/purpleume', text, { 'purpleume-signature': signWebhook(text, secret, new Date()) });

test('GET /healthz is 200', async () => {
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
});

test('a member gets a token for the room with the uid as identity', async () => {
  const res = await post('/token', { room: 'math-101' }, { authorization: 'Bearer uid-student' });
  assert.equal(res.status, 200);
  const { claims } = decodeToken((await res.json()).token);
  assert.equal(claims.sub, 'uid-student');
  assert.equal(claims.room, 'math-101');
  assert.equal(claims.name, 'Name of uid-student');
  assert.equal(claims.exp - claims.iat, 600);
  assert.deepEqual(claims.grants.sources, ['camera', 'microphone']);
});

test('a host may also share the screen', async () => {
  const res = await post('/token', { room: 'math-101' }, { authorization: 'Bearer uid-teacher' });
  assert.deepEqual(decodeToken((await res.json()).token).claims.grants.sources, ['camera', 'microphone', 'screen']);
});

test('no or a bad ID token is 401, a stranger or an unknown room 403, a bad name 400', async () => {
  assert.equal((await post('/token', { room: 'math-101' })).status, 401);
  assert.equal((await post('/token', { room: 'math-101' }, { authorization: 'Bearer forged' })).status, 401);
  assert.equal((await post('/token', { room: 'math-101' }, { authorization: 'Bearer uid-stranger' })).status, 403);
  assert.equal((await post('/token', { room: 'other-room' }, { authorization: 'Bearer uid-student' })).status, 403);
  assert.equal((await post('/token', { room: 'No Spaces' }, { authorization: 'Bearer uid-student' })).status, 400);
  assert.equal((await post('/token', 'not json', { authorization: 'Bearer uid-student' })).status, 400);
});

test('CORS: the preflight and the answer name only the allowed origin', async () => {
  const pre = await fetch(`${base}/token`, { method: 'OPTIONS', headers: { origin: ORIGIN } });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), ORIGIN);
  const other = await fetch(`${base}/token`, { method: 'OPTIONS', headers: { origin: 'https://evil.example' } });
  assert.equal(other.headers.get('access-control-allow-origin'), null);
});

test('a signed webhook is stored once and sets presence', async () => {
  const text = JSON.stringify(event('evt_join', 'participant.joined'));
  assert.equal((await deliver(text)).status, 202);
  assert.equal((await deliver(text)).status, 200); // the retry
  assert.equal(store.events.size, 1);
  assert.equal(store.events.get('evt_join').body, text);
  assert.equal(store.presence.get('math-101/uid-student').online, true);
});

test('an older participant.left does not undo a newer join', async () => {
  const now = Math.floor(Date.now() / 1000);
  await deliver(JSON.stringify(event('evt_j2', 'participant.joined', now + 10)));
  await deliver(JSON.stringify(event('evt_l_old', 'participant.left', now + 5, { reason: 'left' })));
  assert.equal(store.presence.get('math-101/uid-student').online, true);
  await deliver(JSON.stringify(event('evt_l_new', 'participant.left', now + 20, { reason: 'left' })));
  assert.deepEqual(store.presence.get('math-101/uid-student'), { online: false, at: now + 20, reason: 'left' });
});

test('a forged, changed or re-encoded delivery is 400 and not stored', async () => {
  const before = store.events.size;
  const text = JSON.stringify(event('evt_forged', 'participant.joined'));
  assert.equal((await deliver(text, 'whsec_other')).status, 400);
  const sig = signWebhook(text, WEBHOOK_SECRET, new Date());
  assert.equal((await post('/webhooks/purpleume', text.replace('uid-student', 'uid-x'), { 'purpleume-signature': sig })).status, 400);
  assert.equal((await post('/webhooks/purpleume', JSON.stringify(JSON.parse(text), null, 2), { 'purpleume-signature': sig })).status, 400);
  assert.equal(store.events.size, before);
});

test('unknown event types are stored and accepted', async () => {
  assert.equal((await deliver(JSON.stringify(event('evt_new', 'something.new')))).status, 202);
  assert.ok(store.events.has('evt_new'));
});

test('catch-up: only the scheduler, the missed events once, and a cursor', async () => {
  const now = Math.floor(Date.now() / 1000);
  apiEvents.push(event('evt_join', 'participant.joined', now), event('evt_missed', 'room.finished', now + 1));
  assert.equal((await post('/tasks/catch-up', '', { authorization: 'Bearer uid-student' })).status, 401);
  const res = await post('/tasks/catch-up', '', { authorization: 'Bearer scheduler' });
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.equal(out.seen, 2);
  assert.equal(out.added, 1); // evt_join came by webhook already
  assert.ok(store.events.has('evt_missed'));
  assert.equal(await store.getCursor(), new Date((now + 1) * 1000).toISOString());
});

test('wrong methods and paths', async () => {
  assert.equal((await fetch(`${base}/token`)).status, 405);
  assert.equal((await fetch(`${base}/nope`)).status, 404);
});

test('without secrets the routes answer 500 and /healthz still 200', async () => {
  const s = createServer(createApp({ verifyUser, verifyScheduler, store: memoryStore(), client: null, log: quiet }));
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const b = `http://127.0.0.1:${s.address().port}`;
  try {
    assert.equal((await fetch(`${b}/healthz`)).status, 200);
    assert.equal((await fetch(`${b}/token`, { method: 'POST', body: '{}' })).status, 500);
    assert.equal((await fetch(`${b}/webhooks/purpleume`, { method: 'POST', body: '{}' })).status, 500);
  } finally {
    s.close();
  }
});
