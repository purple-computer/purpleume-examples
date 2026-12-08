import { test } from 'node:test';
import assert from 'node:assert/strict';

import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, and the
// REST calls below go to a fake fetch, so nothing is sent to purpleUMe.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.HOST_PASSCODE = 'correct horse battery';

const calls = [];
globalThis.fetch = async (url, init = {}) => {
  calls.push({ url: String(url), method: init.method ?? 'GET' });
  const { pathname } = new URL(String(url));
  if (pathname.endsWith('/participants/guest-00000000-0000-0000-0000-000000000000')) {
    return Response.json({ error: { code: 'not_found', message: 'not found' } }, { status: 404 });
  }
  return new Response(null, { status: 204 });
};

const { POST: token, parse } = await import('../api/token.js');
const { POST: remove } = await import('../api/remove.js');

let n = 0;
function post(path, body, ip = `198.51.100.${++n}`) {
  return new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  });
}
async function join(body) {
  const res = await token(post('/api/token', body));
  return { status: res.status, ...(await res.json()) };
}

test('a guest gets a guest identity, camera and microphone only', async () => {
  const r = await join({ room: 'lobby', name: 'Ana' });
  assert.equal(r.status, 200);
  assert.equal(r.role, 'guest');
  const { claims } = decodeToken(r.token);
  assert.equal(claims.room, 'lobby');
  assert.match(claims.sub, /^guest-[0-9a-f-]{36}$/);
  assert.deepEqual(JSON.parse(claims.metadata), { role: 'guest' });
  assert.deepEqual(claims.grants.sources, ['camera', 'microphone']);
  assert.ok(claims.exp - claims.iat <= 600);
});

test('the host passcode makes a host; a wrong one is refused', async () => {
  const host = await join({ room: 'lobby', name: 'Host', passcode: 'correct horse battery' });
  assert.equal(host.role, 'host');
  assert.match(decodeToken(host.token).claims.sub, /^host-/);

  const wrong = await join({ room: 'lobby', name: 'Eve', passcode: 'not the passcode' });
  assert.equal(wrong.status, 401);
});

test('a seat brings back the same identity and role, in its own room only', async () => {
  const host = await join({ room: 'lobby', name: 'Host', passcode: 'correct horse battery' });
  const again = await join({ room: 'lobby', name: 'Host', seat: host.seat });
  assert.equal(again.role, 'host');
  assert.equal(decodeToken(again.token).claims.sub, decodeToken(host.token).claims.sub);
  assert.equal((await join({ room: 'other', name: 'Host', seat: host.seat })).status, 400);
});

test('room and name are checked', () => {
  assert.ok(parse({ room: 'ab', name: 'x' }).error);
  assert.ok(parse({ room: '../admin', name: 'x' }).error);
  assert.ok(parse({ room: 'lobby', name: '' }).error);
  assert.ok(parse({ room: 'lobby', name: 'a\nb' }).error);
  assert.ok(parse(null).error);
});

test('only a host of the room can remove, and not themself', async () => {
  const host = await join({ room: 'lobby', name: 'Host', passcode: 'correct horse battery' });
  const guest = await join({ room: 'lobby', name: 'Ana' });
  const guestId = decodeToken(guest.token).claims.sub;
  const hostId = decodeToken(host.token).claims.sub;
  calls.length = 0;

  // A guest's seat is not enough.
  assert.equal((await remove(post('/api/remove', { room: 'lobby', identity: hostId, seat: guest.seat }))).status, 403);
  // No seat, or a host seat of another room.
  assert.equal((await remove(post('/api/remove', { room: 'lobby', identity: guestId }))).status, 403);
  const elsewhere = await join({ room: 'other', name: 'Host', passcode: 'correct horse battery' });
  assert.equal((await remove(post('/api/remove', { room: 'lobby', identity: guestId, seat: elsewhere.seat }))).status, 403);
  // The host cannot remove themself.
  assert.equal((await remove(post('/api/remove', { room: 'lobby', identity: hostId, seat: host.seat }))).status, 400);
  assert.equal(calls.length, 0, 'nothing reached the REST API');

  const ok = await remove(post('/api/remove', { room: 'lobby', identity: guestId, seat: host.seat }));
  assert.equal(ok.status, 204);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'DELETE');
  const url = new URL(calls[0].url);
  assert.equal(url.pathname, `/v1/rooms/lobby/participants/${guestId}`);
  assert.notEqual(url.searchParams.get('ban'), 'true', 'a removal, not a ban');
});

test('someone who already left answers 404', async () => {
  const host = await join({ room: 'lobby', name: 'Host', passcode: 'correct horse battery' });
  const res = await remove(post('/api/remove', { room: 'lobby', identity: 'guest-00000000-0000-0000-0000-000000000000', seat: host.seat }));
  assert.equal(res.status, 404);
});

test('without the settings it answers 500 and says what to set', async () => {
  const saved = process.env.HOST_PASSCODE;
  delete process.env.HOST_PASSCODE;
  try {
    const r = await join({ room: 'lobby', name: 'Host', passcode: 'anything at all' });
    assert.equal(r.status, 500);
    assert.match(r.error, /HOST_PASSCODE/);
  } finally {
    process.env.HOST_PASSCODE = saved;
  }
});
