import assert from 'node:assert/strict';
import { test } from 'node:test';

import { POST, TTL, identityOf, parse, seatFor } from '../api/token.js';

// A well-formed secret for the tests, not a real key.
const env = {
  PURPLEUME_API_SECRET: `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`,
  CALL_PASSCODE: 'correct horse battery',
};

function request(body, passcode = env.CALL_PASSCODE) {
  const headers = { 'content-type': 'application/json' };
  if (passcode !== null) headers.authorization = `Bearer ${passcode}`;
  return new Request('http://localhost/api/token', { method: 'POST', headers, body: JSON.stringify(body) });
}

const claims = (token) => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());

test('a token for the room, with a new identity, the name and a seat', async () => {
  const res = await POST(request({ room: 'Quality-Demo', name: 'Ada' }), env);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const { token, seat } = await res.json();
  const c = claims(token);
  assert.equal(c.room, 'quality-demo');
  assert.match(c.sub, /^guest-[0-9a-f-]{36}$/);
  assert.equal(c.name, 'Ada');
  assert.equal(c.exp - c.iat, TTL);
  assert.equal(identityOf(env.PURPLEUME_API_SECRET, 'quality-demo', seat), c.sub);
});

test('an audio room, the microphone only, no messages', async () => {
  const { token } = await (await POST(request({ room: 'quality-demo', name: 'Ada' }), env)).json();
  const c = claims(token);
  assert.equal(c.maxResolution, 'audio');
  assert.deepEqual(c.grants.sources, ['microphone']);
  assert.equal(c.grants.message, false);
});

test('a seat brings back the same identity, in its own room only', async () => {
  const first = await (await POST(request({ room: 'quality-demo', name: 'Ada' }), env)).json();
  const again = await (await POST(request({ room: 'quality-demo', name: 'Ada', seat: first.seat }), env)).json();
  assert.equal(claims(again.token).sub, claims(first.token).sub);
  const other = await POST(request({ room: 'another-room', name: 'Ada', seat: first.seat }), env);
  assert.equal(other.status, 400);
  const forged = `guest-00000000-0000-4000-8000-000000000000.${first.seat.split('.').pop()}`;
  assert.equal((await POST(request({ room: 'quality-demo', name: 'Ada', seat: forged }), env)).status, 400);
});

test('no passcode or a wrong one: 401', async () => {
  assert.equal((await POST(request({ room: 'quality-demo', name: 'Ada' }, null), env)).status, 401);
  assert.equal((await POST(request({ room: 'quality-demo', name: 'Ada' }, 'wrong passcode!!'), env)).status, 401);
});

test('without the secret or with a short passcode: 500, no token', async () => {
  assert.equal((await POST(request({ room: 'quality-demo', name: 'Ada' }), { CALL_PASSCODE: env.CALL_PASSCODE })).status, 500);
  const short = { ...env, CALL_PASSCODE: 'short' };
  assert.equal((await POST(request({ room: 'quality-demo', name: 'Ada' }, 'short'), short)).status, 500);
});

test('room and name checks', () => {
  assert.ok(parse({ room: '../x', name: 'Ada' }).error);
  assert.ok(parse({ room: 'a'.repeat(65), name: 'Ada' }).error);
  assert.ok(parse({ room: 'quality-demo', name: '  ' }).error);
  assert.ok(parse({ room: 'quality-demo', name: 'x'.repeat(41) }).error);
  assert.ok(parse({ room: 'quality-demo', name: 'a\u0007b' }).error);
  assert.ok(parse(null).error);
  assert.deepEqual(parse({ room: ' Quality-Demo ', name: ' Ada ' }), { room: 'quality-demo', name: 'Ada', seat: undefined });
});

test('seatFor and identityOf agree, and reject other identities', () => {
  const s = env.PURPLEUME_API_SECRET;
  const id = 'guest-11111111-2222-4333-8444-555555555555';
  assert.equal(identityOf(s, 'r-1', seatFor(s, 'r-1', id)), id);
  assert.equal(identityOf(s, 'r-1', 'admin.abc'), null);
  assert.equal(identityOf(s, 'r-1', 42), null);
});
