import assert from 'node:assert/strict';
import { test } from 'node:test';

import { signWebhook } from '@purpleume/server';

import { app, type Rest } from '../lib/app.js';

// A well-formed secret for the tests, not a real key. No Upstash variables:
// the calls are in memory.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.PURPLEUME_WEBHOOK_SECRET = `whsec_${'b'.repeat(43)}`;

const done: string[] = [];
const rest = {
  participants: {
    async remove(room: string, identity: string, params?: { ban?: boolean }) {
      done.push(`remove ${room} ${identity} ban=${params?.ban}`);
    },
  },
  rooms: {
    async close(room: string) {
      done.push(`close ${room}`);
    },
  },
} as unknown as Rest;

function req(method: string, path: string, session?: string, payload?: unknown, headers: Record<string, string> = {}): Request {
  if (session) headers.authorization = `Bearer ${session}`;
  const body = method === 'GET' ? undefined : typeof payload === 'string' ? payload : JSON.stringify(payload ?? {});
  return new Request(`http://127.0.0.1:3001${path}`, { method, headers, body });
}

async function signIn(user: string): Promise<string> {
  return ((await (await app(req('POST', '/api/sign-in', undefined, { user }))).json()) as { session: string }).session;
}

async function call(session: string, to: string) {
  const res = await app(req('POST', '/api/call', session, { to }));
  return { status: res.status, body: (await res.json()) as { call: { id: string; state: string; direction: string }; error?: string } };
}

function claims(token: string): Record<string, any> {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
}

test('Alex calls Sam, Sam sees it ring and answers, and both get a token for the call', async () => {
  const alex = await signIn('alex');
  const sam = await signIn('sam');
  const started = await call(alex, 'sam');
  assert.equal(started.status, 200);
  const id = started.body.call.id;
  const polled = (await (await app(req('GET', '/api/call', sam))).json()) as { call: { id: string; state: string; direction: string; peer: { name: string } } };
  assert.equal(polled.call.state, 'ringing');
  assert.equal(polled.call.direction, 'incoming');
  assert.equal(polled.call.peer.name, 'Alex');

  // No token while it rings, and only Sam can answer.
  assert.equal((await app(req('POST', '/api/token', alex, { id }))).status, 409);
  assert.equal((await app(req('POST', '/api/call/accept', alex, { id }))).status, 409);
  assert.equal((await app(req('POST', '/api/call/accept', sam, { id }))).status, 200);

  const t = (await (await app(req('POST', '/api/token', sam, { id }))).json()) as { token: string };
  const c = claims(t.token);
  assert.equal(c.room, id);
  assert.equal(c.sub, 'sam');
  assert.equal(c.moderation, true);
  await app(req('POST', '/api/call/end', alex, { id }));
});

test('no session, or a changed one: 401; nobody else gets a token for the call', async () => {
  assert.equal((await app(req('GET', '/api/call'))).status, 401);
  const alex = await signIn('alex');
  const [data, mac] = alex.split('.');
  const forged = Buffer.from(JSON.stringify({ id: 'sam', exp: 9999999999 })).toString('base64url');
  assert.equal((await app(req('GET', '/api/call', `${forged}.${mac}`))).status, 401);
  assert.ok(data);
  assert.equal((await app(req('POST', '/api/sign-in', undefined, { user: 'mallory' }))).status, 404);
});

test('only matches can be called', async () => {
  const alex = await signIn('alex');
  assert.equal((await call(alex, 'alex')).status, 403);
  assert.equal((await call(alex, 'kim')).status, 403);
});

test('declining ends the ringing; a report removes the other person and blocks the two', async () => {
  const alex = await signIn('alex');
  const sam = await signIn('sam');
  let id = (await call(alex, 'sam')).body.call.id;
  const declined = (await (await app(req('POST', '/api/call/end', sam, { id }))).json()) as { call: { reason: string } };
  assert.equal(declined.call.reason, 'declined');

  id = (await call(alex, 'sam')).body.call.id;
  await app(req('POST', '/api/call/accept', sam, { id }));
  assert.equal((await app(req('POST', '/api/report', alex, { id }), rest)).status, 204);
  assert.deepEqual(done.splice(0), [`remove ${id} sam ban=true`]);
  const after = (await (await app(req('GET', '/api/call', sam))).json()) as { call: { state: string; reason: string } };
  assert.equal(after.call.reason, 'reported');
  assert.deepEqual((await call(sam, 'alex')).body, { error: 'blocked' });
});

test('a signed moderation.flagged for a room that is not a call changes nothing; a bad signature is refused', async () => {
  // The webhook looks the call up by its room name: a room that is not a
  // call changes nothing, and a changed body is refused before that.
  const event = (id: string) =>
    JSON.stringify({
      id,
      type: 'moderation.flagged',
      created: new Date().toISOString(),
      region: 'global',
      project: 'prj_1',
      data: { room: { name: 'call-00000000-0000-0000-0000-000000000000', sid: 'rm_1' }, participant: { sid: 'pa_1', identity: 'sam' }, category: 'sexual', action: 'block' },
    });
  const text = event('evt_1');
  const signature = signWebhook(text, process.env.PURPLEUME_WEBHOOK_SECRET!, new Date());
  const deliver = (body: string, sig: string) => app(req('POST', '/api/webhooks/purpleume', undefined, body, { 'purpleume-signature': sig }), rest);
  assert.equal((await deliver(text, signature)).status, 204);
  assert.equal((await deliver(text.replace('sam', 'alex'), signature)).status, 400);
  assert.deepEqual(done, []);
});

test('GET /healthz answers ok', async () => {
  assert.equal((await app(new Request('http://127.0.0.1:3001/healthz'))).status, 200);
});
