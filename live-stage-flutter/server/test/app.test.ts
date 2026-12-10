import assert from 'node:assert/strict';
import { test } from 'node:test';

import { app, type Rest } from '../lib/app.js';

// A well-formed secret for the tests, not a real key. No Upstash variables:
// the stage is in memory.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.HOST_PASSCODE = 'host passcode 123';
process.env.STAGE_ROOM = 'e2e-stage';

const removed: string[] = [];
const rest = {
  participants: {
    async remove(room: string, identity: string, params?: { ban?: boolean }) {
      removed.push(`${room} ${identity} ban=${params?.ban}`);
    },
  },
} as unknown as Rest;

function post(path: string, bearer?: string, payload: unknown = {}): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (bearer) headers.authorization = `Bearer ${bearer}`;
  return new Request(`http://127.0.0.1:3001${path}`, { method: 'POST', headers, body: JSON.stringify(payload) });
}

const call = async (path: string, bearer?: string, payload?: unknown) => {
  const res = await app(post(path, bearer, payload), rest);
  return { status: res.status, body: res.status === 204 ? {} : ((await res.json()) as Record<string, any>) };
};

function claims(token: string): Record<string, any> {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
}

test('a viewer joins view-only, raises a hand, is brought on stage and gets a token that can publish', async () => {
  const joined = await call('/api/join', undefined, { name: 'Ann' });
  const key = joined.body.key as string;
  assert.match(key, /^v-[0-9a-f-]{36}$/);
  const watch = claims(joined.body.token);
  assert.equal(watch.room, 'e2e-stage');
  assert.equal(watch.sub, key);
  assert.equal(watch.grants.publish, false);

  assert.equal((await call('/api/hand', key, { raised: true })).body.state, 'raised');
  const host = (await call('/api/host/sign-in', undefined, { passcode: 'host passcode 123' })).body.session as string;
  const list = await call('/api/host/stage', host);
  assert.deepEqual(list.body.hands.map((h: { name: string }) => h.name), ['Ann']);
  assert.equal((await call('/api/host/bring', host, { viewer: key })).status, 204);

  assert.equal((await call('/api/me', key)).body.state, 'stage');
  const onStage = claims((await call('/api/token', key)).body.token);
  assert.equal(onStage.grants.publish, true);
  assert.match(onStage.sub, new RegExp(`^${key}\\.stage-`));
  assert.equal(onStage.moderation, true);

  // Send back: the stage identity is removed with a ban, the next token is view-only.
  assert.equal((await call('/api/host/send-back', host, { viewer: key })).status, 204);
  assert.deepEqual(removed.splice(0), [`e2e-stage ${onStage.sub} ban=true`]);
  assert.equal(claims((await call('/api/token', key)).body.token).grants.publish, false);
});

test('a viewer cannot bring themselves on stage, and a hand that is down cannot be brought', async () => {
  const key = (await call('/api/join', undefined, { name: 'Bo' })).body.key as string;
  assert.equal((await call('/api/host/bring', key, { viewer: key })).status, 401);
  const host = (await call('/api/host/sign-in', undefined, { passcode: 'host passcode 123' })).body.session as string;
  assert.equal((await call('/api/host/bring', host, { viewer: key })).status, 409);
});

test('the host passcode is checked, and the host token can publish', async () => {
  assert.equal((await call('/api/host/sign-in', undefined, { passcode: 'nope nope nope' })).status, 403);
  const host = (await call('/api/host/sign-in', undefined, { passcode: 'host passcode 123' })).body.session as string;
  const c = claims((await call('/api/host/token', host)).body.token);
  assert.equal(c.sub, 'host');
  assert.equal(c.grants.publish, true);
});

test('without a viewer key: 401; a made-up one is replaced by a new key at join', async () => {
  assert.equal((await call('/api/token')).status, 401);
  assert.equal((await call('/api/me', 'host')).status, 401);
  const joined = await call('/api/join', 'host', { name: 'Eve' });
  assert.notEqual(joined.body.key, 'host');
});

test('GET /healthz answers ok', async () => {
  assert.equal((await app(new Request('http://127.0.0.1:3001/healthz'))).status, 200);
});
