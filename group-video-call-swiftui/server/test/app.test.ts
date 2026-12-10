import assert from 'node:assert/strict';
import { test } from 'node:test';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.HOST_PASSCODE = 'host passcode for tests';

const { app, TTL } = await import('../lib/app.ts');
const { newMeetingId, roomOf } = await import('../lib/meetings.ts');
const { seal } = await import('../lib/session.ts');

function post(path: string, body?: unknown, session?: string): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (session) headers.authorization = `Bearer ${session}`;
  return app(new Request(`http://localhost${path}`, { method: 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body) }));
}

function claims(token: string): Record<string, any> {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
}

test('GET /healthz answers 200 without any setting', async () => {
  const res = await app(new Request('http://localhost/healthz'));
  assert.equal(res.status, 200);
});

test('a meeting id made by the server names a room; a changed or made-up one does not', () => {
  const id = newMeetingId();
  assert.match(roomOf(id)!, /^meet-[a-z0-9]{10}$/);
  assert.equal(roomOf(id.toUpperCase()), roomOf(id), 'typed in capitals');
  const [random, tag] = id.split('-');
  const other = random.slice(0, 9) + (random[9] === 'a' ? 'b' : 'a');
  assert.equal(roomOf(`${other}-${tag}`), null);
  for (const bad of ['', 'meet', `${random}-000000000000`, random, 42, null]) assert.equal(roomOf(bad), null, String(bad));
});

test('only the host passcode creates a meeting', async () => {
  assert.equal((await post('/api/meetings', { passcode: 'wrong' })).status, 403);
  assert.equal((await post('/api/meetings', {})).status, 403);
  const res = await post('/api/meetings', { passcode: 'host passcode for tests' });
  assert.equal(res.status, 200);
  assert.notEqual(roomOf((await res.json()).id), null);
});

test('a short host passcode in the environment is a setting error, not an open door', async () => {
  process.env.HOST_PASSCODE = 'short';
  try {
    const res = await post('/api/meetings', { passcode: 'short' });
    assert.equal(res.status, 500);
    assert.match((await res.json()).error, /HOST_PASSCODE/);
  } finally {
    process.env.HOST_PASSCODE = 'host passcode for tests';
  }
});

test('join, then a token for the meeting room with the identity and name from the server', async () => {
  const id = newMeetingId();
  const joined = await post(`/api/meetings/${id}/join`, { name: '  Ada\u0007 ' });
  assert.equal(joined.status, 200);
  const { session, identity } = await joined.json();
  assert.match(identity, /^u-[0-9a-f-]{36}$/);

  const res = await post(`/api/meetings/${id}/token`, {}, session);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const c = claims((await res.json()).token);
  assert.equal(c.room, roomOf(id));
  assert.equal(c.sub, identity);
  assert.equal(c.name, 'Ada');
  assert.equal(c.exp - c.iat, TTL);
  const grants = JSON.stringify(c);
  assert.match(grants, /camera/);
  assert.match(grants, /microphone/);
  assert.match(grants, /screen/); // the share of the whole screen
});

test('no token without a session, with a forged one, or with the session of another meeting', async () => {
  const id = newMeetingId();
  assert.equal((await post(`/api/meetings/${id}/token`, {})).status, 401);
  const forged = Buffer.from(JSON.stringify({ meeting: id, identity: 'u-admin', name: 'x', exp: 9e9 })).toString('base64url');
  assert.equal((await post(`/api/meetings/${id}/token`, {}, `${forged}.AAAA`)).status, 401);
  const other = seal({ meeting: newMeetingId(), identity: 'u-1', name: 'Bo' });
  assert.equal((await post(`/api/meetings/${id}/token`, {}, other)).status, 403);
  const expired = seal({ meeting: id, identity: 'u-1', name: 'Bo' }, Date.now() - 13 * 3600 * 1000);
  assert.equal((await post(`/api/meetings/${id}/token`, {}, expired)).status, 401);
});

test('a made-up meeting or an empty name is refused', async () => {
  assert.equal((await post('/api/meetings/abcdefghij-000000000000/join', { name: 'Ada' })).status, 404);
  assert.equal((await post(`/api/meetings/${newMeetingId()}/join`, { name: ' ' })).status, 400);
});
