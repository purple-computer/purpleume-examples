import { test } from 'node:test';
import assert from 'node:assert/strict';

import { decodeToken } from '@purpleume/server';

// A made-up secret of the right shape: tokens are signed locally, and the
// REST calls below go to a fake fetch, so nothing is sent to purpleUMe.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.HOST_PASSCODE = 'correct horse battery';
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.KV_REST_API_URL;
delete process.env.VERCEL;

const removals = [];
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  const m = u.pathname.match(/^\/v1\/rooms\/([^/]+)\/participants\/([^/]+)$/);
  if (init.method === 'DELETE' && m) {
    if (m[2].startsWith('user-00000000')) return Response.json({ error: { code: 'not_found', message: 'gone' } }, { status: 404 });
    removals.push({ room: m[1], identity: m[2], ban: u.searchParams.get('ban') });
    return new Response(null, { status: 204 });
  }
  return Response.json({ error: { code: 'not_found', message: 'not found' } }, { status: 404 });
};

const { POST: token } = await import('../api/token.js');
const { POST: ban } = await import('../api/ban.js');
const { POST: bans } = await import('../api/bans.js');
const { POST: unban } = await import('../api/unban.js');
const { activeBan, addBan, listBans } = await import('../lib/bans.js');

let n = 0;
function post(path, body, cookie) {
  const headers = { 'content-type': 'application/json', 'x-forwarded-for': `198.51.100.${++n}` };
  if (cookie) headers.cookie = cookie;
  return new Request(`http://localhost${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
}
/** A browser: keeps the cookie the server sets. */
function browser() {
  let jar;
  return {
    async join(body) {
      const res = await token(post('/api/token', body, jar));
      const set = res.headers.get('set-cookie');
      if (set) jar = set.split(';')[0];
      return { status: res.status, ...(await res.json()) };
    },
    call: async (fn, path, body) => {
      const res = await fn(post(path, body, jar));
      return { status: res.status, body: res.status === 204 ? null : await res.json() };
    },
  };
}

test('a browser keeps its identity through the signed cookie; a forged cookie gets a new one', async () => {
  const b = browser();
  const first = await b.join({ room: 'lobby', name: 'Ana' });
  const again = await b.join({ room: 'lobby', name: 'Ana' });
  assert.equal(first.status, 200);
  assert.match(first.identity, /^user-[0-9a-f-]{36}$/);
  assert.equal(again.identity, first.identity);
  assert.equal(decodeToken(again.token).claims.sub, first.identity);

  const forged = await token(post('/api/token', { room: 'lobby', name: 'Eve' }, `ban-recipe-user=${first.identity.slice(5)}.forged`));
  assert.notEqual((await forged.json()).identity, first.identity);
});

test('only a host of the room can ban, list or lift', async () => {
  const host = browser();
  const guest = browser();
  const h = await host.join({ room: 'lobby', name: 'Host', passcode: 'correct horse battery' });
  const g = await guest.join({ room: 'lobby', name: 'Ana' });
  assert.equal(h.role, 'host');
  assert.equal(g.role, 'guest');
  assert.equal(g.hostKey, undefined);
  removals.length = 0;

  // The guest, with or without the host's key (it is bound to the host's identity).
  assert.equal((await guest.call(ban, '/api/ban', { room: 'lobby', identity: h.identity })).status, 403);
  assert.equal((await guest.call(ban, '/api/ban', { room: 'lobby', identity: h.identity, hostKey: h.hostKey })).status, 403);
  // The host's key for another room.
  assert.equal((await host.call(ban, '/api/ban', { room: 'other', identity: g.identity, hostKey: h.hostKey })).status, 403);
  assert.equal((await guest.call(bans, '/api/bans', { room: 'lobby' })).status, 403);
  assert.equal((await guest.call(unban, '/api/unban', { room: 'lobby', identity: g.identity })).status, 403);
  // Not themself.
  assert.equal((await host.call(ban, '/api/ban', { room: 'lobby', identity: h.identity, hostKey: h.hostKey })).status, 400);
  assert.equal(removals.length, 0);
  assert.equal(await activeBan('lobby', g.identity), null);
});

test('a ban removes with ban: true, lists the ban and refuses the next token', async () => {
  const host = browser();
  const guest = browser();
  const h = await host.join({ room: 'room-a', name: 'Host', passcode: 'correct horse battery' });
  const g = await guest.join({ room: 'room-a', name: 'Ana' });
  removals.length = 0;

  const r = await host.call(ban, '/api/ban', { room: 'room-a', identity: g.identity, hostKey: h.hostKey, hours: 2, reason: 'spam' });
  assert.equal(r.status, 200);
  assert.equal(r.body.removed, true);
  assert.deepEqual(removals, [{ room: 'room-a', identity: g.identity, ban: 'true' }]);

  const refused = await guest.join({ room: 'room-a', name: 'Ana' });
  assert.equal(refused.status, 403);
  assert.equal(refused.error, 'banned');
  assert.equal((await guest.join({ room: 'room-b', name: 'Ana' })).status, 200, 'a room ban is for that room');

  const list = await host.call(bans, '/api/bans', { room: 'room-a', hostKey: h.hostKey });
  assert.equal(list.body.bans.length, 1);
  assert.equal(list.body.bans[0].identity, g.identity);
  assert.equal(list.body.bans[0].reason, 'spam');

  assert.equal((await host.call(unban, '/api/unban', { room: 'room-a', identity: g.identity, hostKey: h.hostKey })).status, 204);
  assert.equal((await guest.join({ room: 'room-a', name: 'Ana' })).status, 200);
});

test('a ban from every room applies to other rooms too', async () => {
  const host = browser();
  const guest = browser();
  const h = await host.join({ room: 'room-c', name: 'Host', passcode: 'correct horse battery' });
  const g = await guest.join({ room: 'room-c', name: 'Ana' });
  await host.call(ban, '/api/ban', { room: 'room-c', identity: g.identity, hostKey: h.hostKey, everywhere: true });
  const elsewhere = await guest.join({ room: 'room-d', name: 'Ana' });
  assert.equal(elsewhere.status, 403);
  assert.equal(elsewhere.everywhere, true);
});

test('someone who is not in the room is still added to the list', async () => {
  const host = browser();
  const h = await host.join({ room: 'room-e', name: 'Host', passcode: 'correct horse battery' });
  const gone = 'user-00000000-0000-0000-0000-000000000000';
  const r = await host.call(ban, '/api/ban', { room: 'room-e', identity: gone, hostKey: h.hostKey });
  assert.equal(r.status, 200);
  assert.equal(r.body.removed, false);
  assert.ok(await activeBan('room-e', gone));
});

test('hours are checked', async () => {
  const host = browser();
  const h = await host.join({ room: 'room-f', name: 'Host', passcode: 'correct horse battery' });
  for (const hours of [0, 721, 1.5, '3']) {
    assert.equal((await host.call(ban, '/api/ban', { room: 'room-f', identity: 'user-x', hostKey: h.hostKey, hours })).status, 400);
  }
});

test('expired bans no longer count and drop out of the list', async () => {
  const now = Date.now();
  await addBan('room-g', 'user-old', { until: now - 1, everywhere: false, reason: '', by: 'x', at: now - 10 });
  assert.equal(await activeBan('room-g', 'user-old'), null);
  assert.ok(!(await listBans('room-g')).some((b) => b.identity === 'user-old'));
});
