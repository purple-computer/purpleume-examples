import assert from 'node:assert/strict';
import { test } from 'node:test';

import { signWebhook } from '@purpleume/server';

import { app, identityOf, type Rest } from '../lib/app.js';

// A well-formed secret for the tests, not a real key. No Upstash variables:
// the queue is in memory.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.PURPLEUME_WEBHOOK_SECRET = `whsec_${'b'.repeat(43)}`;

const removed: string[] = [];
const rest = {
  participants: {
    async remove(room: string, identity: string, params?: { ban?: boolean }) {
      removed.push(`${room} ${identity} ban=${params?.ban}`);
    },
  },
} as unknown as Rest;

function post(path: string, key?: string, payload?: string, headers: Record<string, string> = {}): Request {
  if (key) headers.authorization = `Bearer ${key}`;
  return new Request(`http://127.0.0.1:3001${path}`, { method: 'POST', headers, body: payload ?? '{}' });
}

async function newVisitor(): Promise<string> {
  const res = await app(post('/api/visitor'));
  return ((await res.json()) as { key: string }).key;
}

function claims(token: string): Record<string, any> {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
}

test('two visitors are paired into the same new room, each with their own identity', async () => {
  const a = await newVisitor();
  const b = await newVisitor();
  assert.match(a, /^u-[0-9a-f-]{36}$/);
  assert.deepEqual(await (await app(post('/api/match', a))).json(), { status: 'waiting' });
  const mb = (await (await app(post('/api/match', b))).json()) as { status: string; token: string };
  assert.equal(mb.status, 'matched');
  const ma = (await (await app(post('/api/match', a))).json()) as { status: string; token: string };
  const ca = claims(ma.token);
  const cb = claims(mb.token);
  assert.equal(ca.room, cb.room);
  assert.match(ca.room, /^random-/);
  assert.equal(ca.sub, identityOf(a));
  assert.equal(cb.sub, identityOf(b));
  // The identity others see is not the key.
  assert.ok(!ca.sub.includes(a));
  assert.equal(ca.moderation, true);
  // Camera, microphone and the text chat; no screen.
  const grants = JSON.stringify(ca);
  assert.match(grants, /"message":true/);
  assert.doesNotMatch(grants, /screen/);
  // A fresh token for the same match, for getToken.
  const t = (await (await app(post('/api/token', a))).json()) as { token: string };
  assert.equal(claims(t.token).room, ca.room);
  await app(post('/api/leave', a));
  await app(post('/api/leave', b));
});

test('without a key, or with a made-up one: 401', async () => {
  assert.equal((await app(post('/api/match'))).status, 401);
  assert.equal((await app(post('/api/match', 'admin'))).status, 401);
});

test('a report removes the other person with a ban and keeps them out of matching', async () => {
  const a = await newVisitor();
  const b = await newVisitor();
  await app(post('/api/match', a));
  const mb = (await (await app(post('/api/match', b))).json()) as { token: string };
  const room = claims(mb.token).room;
  const res = await app(post('/api/report', a), rest);
  assert.equal(res.status, 204);
  assert.deepEqual(removed.splice(0), [`${room} ${identityOf(b)} ban=true`]);
  await app(post('/api/leave', b));
  assert.equal((await app(post('/api/match', b))).status, 403);
});

test('a report without a match: 404', async () => {
  assert.equal((await app(post('/api/report', await newVisitor()), rest)).status, 404);
});

test('a signed moderation.flagged removes the flagged person; a bad signature is refused', async () => {
  const text = JSON.stringify({
    id: 'evt_1',
    type: 'moderation.flagged',
    created: new Date().toISOString(),
    region: 'global',
    project: 'prj_1',
    data: { room: { name: 'random-x', sid: 'rm_1' }, participant: { sid: 'pa_1', identity: 'v-flagged' }, category: 'sexual', action: 'block' },
  });
  const signature = signWebhook(text, process.env.PURPLEUME_WEBHOOK_SECRET!, new Date());
  assert.equal((await app(post('/api/webhooks/purpleume', undefined, text, { 'purpleume-signature': signature }), rest)).status, 204);
  assert.deepEqual(removed.splice(0), ['random-x v-flagged ban=true']);
  const changed = text.replace('v-flagged', 'v-someone');
  assert.equal((await app(post('/api/webhooks/purpleume', undefined, changed, { 'purpleume-signature': signature }), rest)).status, 400);
  assert.deepEqual(removed, []);
});

test('GET /healthz answers ok', async () => {
  assert.equal((await app(new Request('http://127.0.0.1:3001/healthz'))).status, 200);
});
