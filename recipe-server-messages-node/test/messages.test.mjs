import { test } from 'node:test';
import assert from 'node:assert/strict';

import { decodeToken, signWebhook } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, and the
// REST calls below go to a fake fetch, so nothing is sent to purpleUMe.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.STAFF_PASSCODE = 'correct horse battery';
process.env.PURPLEUME_WEBHOOK_SECRET = 'whsec_test_secret_for_the_tests';

const calls = [];
let answer = () => new Response(null, { status: 204 });
globalThis.fetch = async (url, init = {}) => {
  calls.push({ url: String(url), method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : undefined, auth: new Headers(init.headers).get('authorization') });
  return answer(new URL(String(url)));
};
const notFound = () => Response.json({ error: { code: 'not_found', message: 'room not open' } }, { status: 404 });

const { POST: token } = await import('../api/token.js');
const { POST: announce, parse } = await import('../api/announce.js');
const { POST: webhook } = await import('../api/webhook.js');

let n = 0;
function post(path, body, headers = {}) {
  return new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `198.51.100.${++n}`, ...headers },
    body: JSON.stringify(body),
  });
}
const staff = { authorization: 'Bearer correct horse battery' };

function delivery(event, secret = process.env.PURPLEUME_WEBHOOK_SECRET) {
  const raw = JSON.stringify(event);
  return new Request('http://localhost/api/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Purpleume-Signature': signWebhook(raw, secret, new Date()), 'Purpleume-Event-Id': event.id },
    body: raw,
  });
}
const joined = (id, identity = 'guest-1', name = 'Ana') => ({
  id,
  type: 'participant.joined',
  createdAt: new Date().toISOString(),
  data: { room: { name: 'lobby', sid: 'rm_1' }, participant: { sid: 'pa_1', identity, name } },
});

test('a guest token receives messages but may not send them', async () => {
  const res = await token(post('/api/token', { room: 'lobby', name: 'Ana' }));
  assert.equal(res.status, 200);
  const body = await res.json();
  const { claims } = decodeToken(body.token);
  assert.equal(claims.room, 'lobby');
  assert.equal(claims.sub, body.identity);
  assert.equal(claims.grants.message, false);
});

test('announcements need the staff passcode', async () => {
  calls.length = 0;
  assert.equal((await announce(post('/api/announce', { room: 'lobby', text: 'hi' }))).status, 401);
  assert.equal((await announce(post('/api/announce', { room: 'lobby', text: 'hi' }, { authorization: 'Bearer wrong passcode!!' }))).status, 401);
  assert.equal(calls.length, 0, 'nothing reached the REST API');
});

test('the input is checked', () => {
  assert.ok(parse({ room: '', text: 'x' }).error);
  assert.ok(parse({ room: 'lobby', text: '' }).error);
  assert.ok(parse({ room: 'lobby', text: 'x'.repeat(501) }).error);
  assert.ok(parse({ room: 'lobby', text: 'x', to: 'a b/c' }).error);
  assert.deepEqual(parse({ room: 'lobby', text: ' hi ', to: '' }), { room: 'lobby', text: 'hi', to: undefined });
});

test('an announcement goes to everyone on the system topic', async () => {
  calls.length = 0;
  const res = await announce(post('/api/announce', { room: 'lobby', text: 'Five minutes left' }, staff));
  assert.equal(res.status, 204);
  assert.equal(calls.length, 1);
  const [call] = calls;
  assert.equal(call.method, 'POST');
  assert.equal(new URL(call.url).pathname, '/v1/rooms/lobby/messages');
  assert.match(call.auth, /^Bearer pum_sk_/);
  assert.equal(call.body.topic, 'system');
  assert.deepEqual(JSON.parse(call.body.payload), { kind: 'announcement', text: 'Five minutes left' });
  assert.equal(call.body.to, undefined, 'everyone in the room');
});

test('an announcement to one identity carries to', async () => {
  calls.length = 0;
  await announce(post('/api/announce', { room: 'lobby', text: 'You are next', to: 'guest-7' }, staff));
  assert.deepEqual(calls[0].body.to, ['guest-7']);
});

test('an empty room answers 404', async () => {
  answer = notFound;
  try {
    assert.equal((await announce(post('/api/announce', { room: 'lobby', text: 'hi' }, staff))).status, 404);
  } finally {
    answer = () => new Response(null, { status: 204 });
  }
});

test('a delivery with a bad signature is refused and nothing is sent', async () => {
  calls.length = 0;
  const res = await webhook(delivery(joined('evt_bad'), 'whsec_someone_else'));
  assert.equal(res.status, 400);
  assert.equal(calls.length, 0);
});

test('participant.joined sends a welcome to that participant only, once', async () => {
  calls.length = 0;
  const res = await webhook(delivery(joined('evt_1', 'guest-42', 'Ana')));
  assert.equal(res.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(new URL(calls[0].url).pathname, '/v1/rooms/lobby/messages');
  assert.deepEqual(calls[0].body.to, ['guest-42']);
  assert.deepEqual(JSON.parse(calls[0].body.payload), { kind: 'welcome', text: 'Welcome, Ana. Notices from the organisers appear here.' });

  // The same event again (a retry): answered 200, nothing sent.
  const again = await webhook(delivery(joined('evt_1', 'guest-42', 'Ana')));
  assert.equal(again.status, 200);
  assert.equal((await again.json()).status, 'duplicate');
  assert.equal(calls.length, 1);
});

test('other events are acknowledged without a message', async () => {
  calls.length = 0;
  const res = await webhook(delivery({ id: 'evt_2', type: 'room.finished', createdAt: new Date().toISOString(), data: { room: { name: 'lobby', sid: 'rm_1' } } }));
  assert.equal(res.status, 200);
  assert.equal(calls.length, 0);
});

test('a participant who already left is not retried', async () => {
  answer = notFound;
  try {
    const res = await webhook(delivery(joined('evt_3')));
    assert.equal(res.status, 200);
  } finally {
    answer = () => new Response(null, { status: 204 });
  }
});

test('a failure answers 500 so purpleUMe retries, and the retry sends', async () => {
  answer = () => Response.json({ error: { code: 'internal', message: 'oops' } }, { status: 500 });
  try {
    assert.equal((await webhook(delivery(joined('evt_4')))).status, 500);
  } finally {
    answer = () => new Response(null, { status: 204 });
  }
  calls.length = 0;
  assert.equal((await webhook(delivery(joined('evt_4')))).status, 200);
  assert.equal(calls.length, 1);
});

test('without the webhook secret it answers 500 and says what to set', async () => {
  const saved = process.env.PURPLEUME_WEBHOOK_SECRET;
  delete process.env.PURPLEUME_WEBHOOK_SECRET;
  try {
    const res = await webhook(delivery(joined('evt_5'), saved));
    assert.equal(res.status, 500);
    assert.match((await res.json()).error, /PURPLEUME_WEBHOOK_SECRET/);
  } finally {
    process.env.PURPLEUME_WEBHOOK_SECRET = saved;
  }
});
