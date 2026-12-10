import assert from 'node:assert/strict';
import { test } from 'node:test';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.CALL_PASSCODE = 'call passcode for tests';

const { app, TTL } = await import('../lib/app.ts');
const { seal } = await import('../lib/session.ts');

function post(path: string, body?: unknown, session?: string): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (session) headers.authorization = `Bearer ${session}`;
  return app(new Request(`http://localhost${path}`, { method: 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body) }));
}

function claims(token: string): Record<string, any> {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
}

async function signIn(name = 'Ada'): Promise<{ session: string; identity: string }> {
  const res = await post('/api/sign-in', { passcode: 'call passcode for tests', name });
  assert.equal(res.status, 200);
  return res.json();
}

test('GET /healthz answers 200 without any setting', async () => {
  const res = await app(new Request('http://localhost/healthz'));
  assert.equal(res.status, 200);
});

test('only the passcode signs in, and a name is needed', async () => {
  assert.equal((await post('/api/sign-in', { passcode: 'wrong', name: 'Ada' })).status, 403);
  assert.equal((await post('/api/sign-in', { name: 'Ada' })).status, 403);
  assert.equal((await post('/api/sign-in', { passcode: 'call passcode for tests', name: ' \u0007 ' })).status, 400);
  const { identity } = await signIn();
  assert.match(identity, /^u-[0-9a-f-]{36}$/);
});

test('a short passcode in the environment is a setting error, not an open door', async () => {
  process.env.CALL_PASSCODE = 'short';
  try {
    const res = await post('/api/sign-in', { passcode: 'short', name: 'Ada' });
    assert.equal(res.status, 500);
    assert.match((await res.json()).error, /CALL_PASSCODE/);
  } finally {
    process.env.CALL_PASSCODE = 'call passcode for tests';
  }
});

test('a token for the room, with the identity and the name from the session', async () => {
  const { session, identity } = await signIn('  Ada\u0007 ');
  const res = await post('/api/token', { room: 'e2e-room_1', identity: 'u-admin' }, session);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const c = claims((await res.json()).token);
  assert.equal(c.room, 'e2e-room_1');
  assert.equal(c.sub, identity, 'an identity in the body is ignored');
  assert.equal(c.name, 'Ada');
  assert.equal(c.exp - c.iat, TTL);
  const grants = JSON.stringify(c);
  assert.match(grants, /camera/);
  assert.match(grants, /microphone/);
  assert.doesNotMatch(grants, /screen/);
});

test('no token without a session, with a forged or expired one', async () => {
  assert.equal((await post('/api/token', { room: 'r' })).status, 401);
  const forged = Buffer.from(JSON.stringify({ identity: 'u-admin', name: 'x', exp: 9e9 })).toString('base64url');
  assert.equal((await post('/api/token', { room: 'r' }, `${forged}.AAAA`)).status, 401);
  const expired = seal({ identity: 'u-1', name: 'Bo' }, Date.now() - 13 * 3600 * 1000);
  assert.equal((await post('/api/token', { room: 'r' }, expired)).status, 401);
});

test('a room name outside the rule is refused', async () => {
  const { session } = await signIn();
  for (const room of ['', 'two words', 'a/b', 'x'.repeat(65), 42, null]) {
    assert.equal((await post('/api/token', { room }, session)).status, 400, String(room));
  }
});

test('other paths and methods are 404', async () => {
  assert.equal((await post('/api/rooms')).status, 404);
  assert.equal((await app(new Request('http://localhost/api/token'))).status, 404);
});
