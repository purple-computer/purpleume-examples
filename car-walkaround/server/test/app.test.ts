import assert from 'node:assert/strict';
import { test } from 'node:test';

import { signWebhook } from '@purpleume/server';

// Made-up secrets of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.SALES_PASSCODE = 'sales passcode for tests';
process.env.PURPLEUME_WEBHOOK_SECRET = 'whsec_test_secret_for_the_walkaround_tests';

const { app } = await import('../lib/app.ts');
const { setRest } = await import('../lib/purpleume.ts');
const { seal } = await import('../lib/seal.ts');
const { setLog } = await import('../lib/webhooks.ts');

const closed: string[] = [];
setRest({ rooms: { close: async (room: string) => void closed.push(room) } } as never);
const logged: unknown[] = [];
setLog((line) => logged.push(line));

function call(path: string, body?: unknown, session?: string): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (session) headers.authorization = `Bearer ${session}`;
  return app(new Request(`https://cars.example${path}`, { method: 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body) }));
}
const claims = (token: string): Record<string, any> => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());

async function sales(): Promise<string> {
  return (await (await call('/api/sales/sign-in', { name: 'Sam', passcode: 'sales passcode for tests' })).json()).session;
}
async function newWalkaround(session: string): Promise<{ walkaround: string; link: string; vehicle: string }> {
  return (await call('/api/walkarounds', { vehicle: '2021 Mazda CX-5, grey' }, session)).json();
}

test('GET /healthz answers 200', async () => {
  assert.equal((await app(new Request('https://cars.example/healthz'))).status, 200);
});

test('the salesperson signs in with the passcode; only they make walkarounds', async () => {
  assert.equal((await call('/api/sales/sign-in', { name: 'Sam', passcode: 'not the passcode' })).status, 403);
  assert.equal((await call('/api/walkarounds', { vehicle: 'x' })).status, 401);
  const s = await sales();
  assert.equal((await call('/api/walkarounds', { vehicle: ' ' }, s)).status, 400);
  const { walkaround, link, vehicle } = await newWalkaround(s);
  assert.equal(vehicle, '2021 Mazda CX-5, grey');
  assert.equal(link, `https://cars.example/#${walkaround}`);
});

test("the salesperson's token: camera and microphone, receives messages; the buyer's: microphone and messages", async () => {
  const s = await sales();
  const { walkaround } = await newWalkaround(s);
  const sc = claims((await (await call('/api/token', { walkaround }, s)).json()).token);
  assert.match(sc.room, /^walk-[0-9a-f]{12}$/);
  assert.deepEqual(sc.grants.sources, ['camera', 'microphone']);
  assert.equal(sc.grants.message, false);
  assert.equal(sc.metadata, '{"role":"sales"}');
  assert.equal(sc.maxResolution, '720p');

  const joined = await (await call('/api/walkarounds/join', { walkaround, name: 'Ben' })).json();
  assert.equal(joined.vehicle, '2021 Mazda CX-5, grey');
  const bc = claims((await (await call('/api/token', {}, joined.session)).json()).token);
  assert.equal(bc.room, sc.room);
  assert.deepEqual(bc.grants.sources, ['microphone']);
  assert.equal(bc.grants.message, true);
  assert.equal(bc.metadata, '{"role":"buyer"}');
  assert.equal(bc.maxResolution, '720p');
});

test('a changed or expired link, or a buyer acting as the salesperson, gets nothing', async () => {
  const s = await sales();
  const { walkaround } = await newWalkaround(s);
  assert.equal((await call('/api/walkarounds/join', { walkaround: `${walkaround}x`, name: 'Ben' })).status, 404);
  const old = seal('walkaround', { room: 'walk-000000000000', vehicle: 'x' }, 60, Date.now() - 120_000);
  assert.equal((await call('/api/walkarounds/join', { walkaround: old, name: 'Ben' })).status, 404);
  assert.equal((await call('/api/token', { walkaround })).status, 401);
  const { session } = await (await call('/api/walkarounds/join', { walkaround, name: 'Ben' })).json();
  assert.equal((await call('/api/walkarounds/end', { walkaround }, session)).status, 401);
  assert.equal((await call('/api/walkarounds', { vehicle: 'x' }, session)).status, 401);
});

test('the salesperson ends the walkaround: the room is closed', async () => {
  const s = await sales();
  const { walkaround } = await newWalkaround(s);
  const room = claims((await (await call('/api/token', { walkaround }, s)).json()).token).room;
  assert.equal((await call('/api/walkarounds/end', { walkaround }, s)).status, 200);
  assert.equal(closed.at(-1), room);
});

function delivery(event: object, secret = process.env.PURPLEUME_WEBHOOK_SECRET!): Request {
  const raw = JSON.stringify(event);
  return new Request('https://cars.example/api/webhooks', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'purpleume-signature': signWebhook(raw, secret, Math.floor(Date.now() / 1000)) },
    body: raw,
  });
}
const event = (type: string, room: string, usage?: object) => ({
  id: `evt_${Math.random()}`,
  type,
  created: 1765400000,
  region: 'global',
  project: 'prj_test',
  apiVersion: '2026-11-01',
  data: { room: { name: room, sid: 'RM_x' }, usage },
});

test('webhooks: a signed room.started and room.finished of a walkaround are logged', async () => {
  logged.length = 0;
  assert.equal((await app(delivery(event('room.started', 'walk-0123456789ab')))).status, 200);
  assert.equal((await app(delivery(event('room.finished', 'walk-0123456789ab', { durationSeconds: 1260 })))).status, 200);
  assert.deepEqual(logged, [
    { event: 'room.started', room: 'walk-0123456789ab', at: '2025-12-10T20:53:20.000Z', minutes: undefined },
    { event: 'room.finished', room: 'walk-0123456789ab', at: '2025-12-10T20:53:20.000Z', minutes: 21 },
  ]);
});

test('webhooks: rooms of other apps are skipped, and a bad signature is refused', async () => {
  logged.length = 0;
  assert.equal((await app(delivery(event('room.started', 'standup')))).status, 200);
  assert.equal(logged.length, 0);
  assert.equal((await app(delivery(event('room.started', 'walk-0123456789ab'), 'whsec_another_secret_entirely'))).status, 401);
  const unsigned = new Request('https://cars.example/api/webhooks', { method: 'POST', body: '{}' });
  assert.equal((await app(unsigned)).status, 401);
  assert.equal(logged.length, 0);
});
