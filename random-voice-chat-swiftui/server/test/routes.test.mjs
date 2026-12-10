import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;

const { MemoryStore } = await import('../lib/memory-store.mjs');
const { nicknameOf } = await import('../lib/nickname.mjs');
const { setRest } = await import('../lib/purpleume.mjs');
const { handle } = await import('../lib/routes.mjs');
const { identityOf, setStore } = await import('../lib/voice.mjs');

const ADA = 'd-11111111-1111-4111-8111-111111111111';
const BOB = 'd-22222222-2222-4222-8222-222222222222';
let removed;

beforeEach(() => {
  setStore(new MemoryStore());
  removed = [];
  setRest({ participants: { remove: async (...args) => void removed.push(args) } });
});

function call(path, device, ip) {
  const headers = {};
  if (device) headers.authorization = `Bearer ${device}`;
  if (ip) headers['x-forwarded-for'] = ip;
  return handle(new Request(`http://127.0.0.1:3001${path}`, { method: 'POST', headers }));
}
const claims = (token) => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());

test('a caller without a device id gets one, and keeps it', async () => {
  const body = await (await call('/api/match')).json();
  assert.equal(body.status, 'waiting');
  assert.match(body.device, /^d-[0-9a-f-]{36}$/);
  const again = await (await call('/api/match', body.device)).json();
  assert.equal(again.device, undefined);
});

test('a match gives both a voice-only token: audio room, microphone only, a nickname', async () => {
  assert.equal((await (await call('/api/match', ADA)).json()).status, 'waiting');
  const b = await (await call('/api/match', BOB)).json();
  assert.equal(b.status, 'matched');
  const a = await (await call('/api/match', ADA)).json();
  const ca = claims(a.token);
  const cb = claims(b.token);
  assert.equal(ca.room, cb.room);
  assert.equal(ca.sub, identityOf(ADA));
  assert.notEqual(ca.sub, ADA, 'the device id is never shown in the room');
  assert.equal(ca.maxResolution, 'audio');
  assert.deepEqual(ca.grants, { publish: true, subscribe: true, sources: ['microphone'], message: false });
  assert.equal(ca.name, a.nickname);
  assert.equal(a.nickname, nicknameOf(identityOf(ADA), ca.room).name);
  assert.deepEqual(JSON.parse(ca.metadata), { colour: a.colour });
});

test('no device id or no match gets no token', async () => {
  assert.equal((await call('/api/token')).status, 404);
  assert.equal((await call('/api/token', ADA)).status, 404);
  assert.equal((await call('/api/token', 'Bearer-of-nothing')).status, 404);
});

test('Report removes the stranger with a ban and keeps their device and address out of matching', async () => {
  await call('/api/match', ADA, '198.51.100.1');
  await call('/api/match', BOB, '198.51.100.2');
  const room = claims((await (await call('/api/token', ADA)).json()).token).room;
  assert.equal((await call('/api/report', ADA)).status, 204);
  assert.deepEqual(removed, [[room, identityOf(BOB), { ban: true }]]);
  assert.equal((await call('/api/match', BOB)).status, 403);
  // Another device from the same address is kept out too.
  assert.equal((await call('/api/match', 'd-33333333-3333-4333-8333-333333333333', '198.51.100.2')).status, 403);
  assert.equal((await call('/api/match', ADA, '198.51.100.1')).status, 200);
});

test('a reported stranger who already left is banned all the same', async () => {
  setRest({ participants: { remove: async () => { throw Object.assign(new Error('gone'), { code: 'not_found' }); } } });
  await call('/api/match', ADA);
  await call('/api/match', BOB);
  assert.equal((await call('/api/report', ADA)).status, 204);
  assert.equal((await call('/api/match', BOB)).status, 403);
});

test('Leave takes the caller out of the queue', async () => {
  await call('/api/match', ADA);
  assert.equal((await call('/api/leave', ADA)).status, 204);
  assert.equal((await (await call('/api/match', BOB)).json()).status, 'waiting');
});

test('without the secret: a 500 that says what to set', async () => {
  const saved = process.env.PURPLEUME_API_SECRET;
  delete process.env.PURPLEUME_API_SECRET;
  try {
    const res = await call('/api/match', ADA);
    assert.equal(res.status, 500);
    assert.match((await res.json()).error, /PURPLEUME_API_SECRET/);
  } finally {
    process.env.PURPLEUME_API_SECRET = saved;
  }
});
