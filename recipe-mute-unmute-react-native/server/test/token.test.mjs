import assert from 'node:assert/strict';
import { test } from 'node:test';

import { decodeToken } from '@purpleume/server';

import { handleToken, identityOf } from '../lib/token.js';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
const env = { PURPLEUME_API_SECRET: `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`, CALL_PASSCODE: 'correct horse battery', HOST_PASSCODE: 'host staple battery' };

function request(body, passcode = env.CALL_PASSCODE, method = 'POST') {
  const headers = { 'content-type': 'application/json' };
  if (passcode !== null) headers.authorization = `Bearer ${passcode}`;
  return new Request('http://localhost/api/token', { method, headers, body: method === 'POST' ? JSON.stringify(body) : undefined });
}

test('a token for the room, with a server-made identity, camera and microphone only', async () => {
  const res = await handleToken(request({ room: 'Demo-1', name: 'Ada' }), env);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const { token, seat } = await res.json();
  const { claims } = decodeToken(token);
  assert.equal(claims.room, 'demo-1');
  assert.equal(claims.name, 'Ada');
  assert.match(claims.sub, /^user-[0-9a-f]{16}$/);
  assert.deepEqual(claims.grants.sources, ['camera', 'microphone']);
  assert.equal(claims.grants.message, false);
  assert.ok(claims.exp - claims.iat <= 600);
  assert.equal(identityOf(env.PURPLEUME_API_SECRET, 'demo-1', seat), claims.sub);
});

test('the host passcode makes a host, and a seat keeps the role', async () => {
  const res = await handleToken(request({ room: 'demo', name: 'Teacher' }, env.HOST_PASSCODE), env);
  const host = await res.json();
  assert.equal(host.host, true);
  assert.match(decodeToken(host.token).claims.sub, /^host-[0-9a-f]{16}$/);
  const guest = await (await handleToken(request({ room: 'demo', name: 'Ada' }), env)).json();
  assert.equal(guest.host, false);
  // A guest cannot take over the host's seat.
  assert.equal((await handleToken(request({ room: 'demo', name: 'Ada', seat: host.seat }), env)).status, 403);
});

test('the seat brings back the same identity, in its own room only', async () => {
  const first = await (await handleToken(request({ room: 'demo', name: 'Ada' }), env)).json();
  const again = await (await handleToken(request({ room: 'demo', name: 'Ada', seat: first.seat }), env)).json();
  assert.equal(decodeToken(again.token).claims.sub, decodeToken(first.token).claims.sub);
  assert.equal((await handleToken(request({ room: 'other', name: 'Ada', seat: first.seat }), env)).status, 403);
  assert.equal((await handleToken(request({ room: 'demo', name: 'Ada', seat: 'user-0123456789abcdef.forged' }), env)).status, 403);
});

test('no passcode or a wrong one: 401', async () => {
  assert.equal((await handleToken(request({ room: 'demo', name: 'Ada' }, null), env)).status, 401);
  assert.equal((await handleToken(request({ room: 'demo', name: 'Ada' }, 'wrong passcode!!'), env)).status, 401);
});

test('bad room or name: 400; GET: 405', async () => {
  assert.equal((await handleToken(request({ room: '../x', name: 'Ada' }), env)).status, 400);
  assert.equal((await handleToken(request({ room: 'demo', name: '  ' }), env)).status, 400);
  assert.equal((await handleToken(request({ room: 'demo', name: 'a'.repeat(41) }), env)).status, 400);
  assert.equal((await handleToken(request(null, env.CALL_PASSCODE, 'GET'), env)).status, 405);
});

test('without the secret or with a short passcode, nothing is signed', async () => {
  assert.equal((await handleToken(request({ room: 'demo', name: 'Ada' }), { CALL_PASSCODE: env.CALL_PASSCODE })).status, 500);
  const short = { ...env, CALL_PASSCODE: 'short' };
  assert.equal((await handleToken(request({ room: 'demo', name: 'Ada' }, 'short'), short)).status, 500);
  const sameTwice = { ...env, HOST_PASSCODE: env.CALL_PASSCODE };
  assert.equal((await handleToken(request({ room: 'demo', name: 'Ada' }), sameTwice)).status, 500);
});
