import { test } from 'node:test';
import assert from 'node:assert/strict';

import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.HOST_PASSCODE = 'correct horse battery';
const { POST, GRANTS, LIMIT } = await import('../api/token.js');

let n = 0;
function request(body, ip = `198.51.100.${++n}`) {
  return new Request('http://localhost/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  });
}
async function mint(body) {
  const res = await POST(request(body));
  return { res, body: await res.json() };
}

test('a guest: identity guest:<user id>, the name, the title in metadata, guest grants', async () => {
  const { res, body } = await mint({ room: 'lobby', name: 'Ana', title: 'Sales lead', role: 'guest' });
  assert.equal(res.status, 200);
  const { claims } = decodeToken(body.token);
  assert.equal(claims.room, 'meta-lobby');
  assert.match(claims.sub, /^guest:u_[0-9a-z]{12}$/);
  assert.equal(claims.sub, body.identity);
  assert.equal(claims.name, 'Ana');
  assert.deepEqual(JSON.parse(claims.metadata), { title: 'Sales lead' });
  assert.deepEqual(claims.grants, GRANTS.guest);
  assert.equal(claims.grants.message, false);
  assert.ok(claims.exp - claims.iat <= 600);
});

test('a viewer cannot publish', async () => {
  const { body } = await mint({ room: 'lobby', name: 'Bo', role: 'viewer' });
  const { claims } = decodeToken(body.token);
  assert.match(claims.sub, /^viewer:/);
  assert.equal(claims.grants.publish, false);
  assert.equal(claims.grants.subscribe, true);
  assert.deepEqual(JSON.parse(claims.metadata), { title: '' });
});

test('a host needs the passcode', async () => {
  assert.equal((await mint({ room: 'lobby', name: 'Cy', role: 'host' })).res.status, 403);
  assert.equal((await mint({ room: 'lobby', name: 'Cy', role: 'host', passcode: 'wrong passcode!' })).res.status, 403);
  const { res, body } = await mint({ room: 'lobby', name: 'Cy', role: 'host', passcode: 'correct horse battery' });
  assert.equal(res.status, 200);
  const { claims } = decodeToken(body.token);
  assert.match(claims.sub, /^host:/);
  assert.deepEqual(claims.grants.sources, ['camera', 'microphone', 'screen']);
  assert.equal(claims.grants.message, true);
});

test('the identity is never taken from the client', async () => {
  const { body } = await mint({ room: 'lobby', name: 'Eve', role: 'guest', identity: 'host:u_admin' });
  assert.match(decodeToken(body.token).claims.sub, /^guest:u_/);
});

test('a reconnect with the seat keeps the identity and the role, whatever the page asks', async () => {
  const first = await mint({ room: 'lobby', name: 'Ana', role: 'guest' });
  const again = await mint({ room: 'lobby', name: 'Ana', role: 'host', seat: first.body.seat });
  assert.equal(again.res.status, 200);
  assert.equal(decodeToken(again.body.token).claims.sub, first.body.identity);
  assert.deepEqual(decodeToken(again.body.token).claims.grants, GRANTS.guest);
  // A seat of another room, or a seat with a changed identity, is refused.
  assert.equal((await mint({ room: 'other-room', name: 'Ana', role: 'guest', seat: first.body.seat })).res.status, 400);
  const forged = first.body.seat.replace(/^guest:/, 'host:');
  assert.equal((await mint({ room: 'lobby', name: 'Ana', role: 'guest', seat: forged })).res.status, 400);
});

test('bad input is refused', async () => {
  for (const body of [
    { room: 'A B', name: 'Ana', role: 'guest' },
    { room: 'lobby', name: '', role: 'guest' },
    { room: 'lobby', name: 'x'.repeat(41), role: 'guest' },
    { room: 'lobby', name: 'Ana', title: 'x'.repeat(41), role: 'guest' },
    { room: 'lobby', name: 'Ana', role: 'admin' },
    { room: 'lobby', name: 'Ana', role: 'toString' },
  ]) {
    assert.equal((await mint(body)).res.status, 400, JSON.stringify(body));
  }
});

test('too many requests from one address', async () => {
  let last;
  for (let i = 0; i <= LIMIT; i++) last = await POST(request({ room: 'lobby', name: 'Ana', role: 'guest' }, '203.0.113.9'));
  assert.equal(last.status, 429);
});

test('without the secret it answers 500 and says what to set', async () => {
  delete process.env.PURPLEUME_API_SECRET;
  const { POST: fresh } = await import(`../api/token.js?fresh=${Date.now()}`);
  const res = await fresh(request({ room: 'lobby', name: 'Ana', role: 'guest' }));
  assert.equal(res.status, 500);
  assert.match((await res.json()).error, /PURPLEUME_API_SECRET/);
});
