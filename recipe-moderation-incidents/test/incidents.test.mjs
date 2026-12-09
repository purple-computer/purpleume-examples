import { test } from 'node:test';
import assert from 'node:assert/strict';

// A made-up secret of the right shape. The REST calls go to a fake fetch, so
// nothing is sent to purpleUMe.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.STAFF_PASSCODE = 'correct horse battery';

const incident = (i, identity, category, room = 'lobby') => ({
  id: `inc_${i}`,
  createdAt: new Date(Date.UTC(2026, 11, 9, 12, 0, 60 - i)).toISOString(),
  region: 'global',
  room: { name: room, sid: 'rm_1' },
  participant: { sid: `pa_${identity}`, identity },
  track: { sid: `tr_${i}`, source: 'camera' },
  category,
  score: 0.91,
  action: 'blur',
});
// Two pages: the second one is fetched with the first page's cursor.
const PAGES = {
  '': { data: [incident(1, 'user-7', 'sexual'), incident(2, 'user-3', 'violence'), incident(3, 'user-7', 'sexual')], nextCursor: 'c2' },
  c2: { data: [incident(4, 'user-7', 'dangerous'), incident(5, 'user-9', 'sexual', 'other')], nextCursor: null },
};

const calls = [];
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  calls.push({ path: u.pathname, method: init.method ?? 'GET', query: Object.fromEntries(u.searchParams) });
  if (u.pathname === '/v1/moderation/incidents') return Response.json(PAGES[u.searchParams.get('cursor') ?? '']);
  if (u.pathname.endsWith('/participants/user-gone')) return Response.json({ error: { code: 'not_found', message: 'not in the room' } }, { status: 404 });
  return new Response(null, { status: 204 });
};

const { GET } = await import('../api/incidents.js');
const { POST: ban } = await import('../api/ban.js');
const { parseQuery } = await import('../lib/review.js');
const { isValidRoom } = await import('@purpleume/server');

let n = 0;
function req(method, path, body, passcode = 'correct horse battery') {
  return new Request(`http://localhost${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `198.51.100.${++n}`, ...(passcode ? { authorization: `Bearer ${passcode}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test('a missing or wrong passcode is refused before any REST call', async () => {
  calls.length = 0;
  assert.equal((await GET(req('GET', '/api/incidents', undefined, null))).status, 401);
  assert.equal((await GET(req('GET', '/api/incidents', undefined, 'wrong passcode'))).status, 401);
  assert.equal((await ban(req('POST', '/api/ban', { room: 'lobby', identity: 'user-7' }, 'wrong passcode'))).status, 401);
  assert.equal(calls.length, 0);
});

test('every page is fetched, since and room go to the API', async () => {
  calls.length = 0;
  const res = await GET(req('GET', '/api/incidents?days=30&room=lobby'));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.incidents.length, 5);
  assert.equal(body.truncated, false);
  const listed = calls.filter((c) => c.path === '/v1/moderation/incidents');
  assert.equal(listed.length, 2);
  assert.equal(listed[1].query.cursor, 'c2');
  assert.equal(listed[0].query.room, 'lobby');
  const since = Date.parse(listed[0].query.since);
  assert.ok(Math.abs(Date.now() - 30 * 86_400_000 - since) < 60_000, 'since is 30 days back');
  assert.deepEqual(body.incidents[0], { id: 'inc_1', at: body.incidents[0].at, room: 'lobby', identity: 'user-7', source: 'camera', category: 'sexual', score: 0.91, action: 'blur' });
});

test('the identities flagged most often come first', async () => {
  const { offenders } = await (await GET(req('GET', '/api/incidents'))).json();
  assert.deepEqual(offenders.map((o) => [o.identity, o.incidents]), [['user-7', 3], ['user-3', 1], ['user-9', 1]]);
  assert.deepEqual(offenders[0].categories, { sexual: 2, dangerous: 1 });
});

test('the category is filtered here', async () => {
  const { incidents, offenders } = await (await GET(req('GET', '/api/incidents?category=sexual'))).json();
  assert.deepEqual(incidents.map((r) => r.id), ['inc_1', 'inc_3', 'inc_5']);
  assert.deepEqual(offenders.map((o) => [o.identity, o.incidents]), [['user-7', 2], ['user-9', 1]]);
});

test('the filters are checked', () => {
  assert.ok(parseQuery(new URLSearchParams('days=0'), isValidRoom).error);
  assert.ok(parseQuery(new URLSearchParams('days=91'), isValidRoom).error);
  assert.ok(parseQuery(new URLSearchParams('days=abc'), isValidRoom).error);
  assert.ok(parseQuery(new URLSearchParams('category=spam'), isValidRoom).error);
  assert.ok(parseQuery(new URLSearchParams('room=a b'), isValidRoom).error);
  assert.equal(parseQuery(new URLSearchParams(''), isValidRoom, 0).since, new Date(-7 * 86_400_000).toISOString());
});

test('a ban removes the participant with ban=true', async () => {
  calls.length = 0;
  const res = await ban(req('POST', '/api/ban', { room: 'lobby', identity: 'user-7', note: 'repeat' }));
  assert.equal(res.status, 204);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'DELETE');
  assert.equal(calls[0].path, '/v1/rooms/lobby/participants/user-7');
  assert.equal(calls[0].query.ban, 'true');
});

test('someone not in the room answers 404, bad input 400', async () => {
  assert.equal((await ban(req('POST', '/api/ban', { room: 'lobby', identity: 'user-gone' }))).status, 404);
  assert.equal((await ban(req('POST', '/api/ban', { room: 'lobby' }))).status, 400);
  assert.equal((await ban(req('POST', '/api/ban', { room: '../x', identity: 'user-7' }))).status, 400);
});

test('without the passcode setting it answers 500 and says what to set', async () => {
  const saved = process.env.STAFF_PASSCODE;
  delete process.env.STAFF_PASSCODE;
  try {
    const res = await GET(req('GET', '/api/incidents'));
    assert.equal(res.status, 500);
    assert.match((await res.json()).error, /STAFF_PASSCODE/);
  } finally {
    process.env.STAFF_PASSCODE = saved;
  }
});
