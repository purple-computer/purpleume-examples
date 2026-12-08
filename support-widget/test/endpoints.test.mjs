import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { decodeToken } from '@purpleume/server';

// Made-up values of the right shape: tokens are signed locally. Closing a room
// would call purpleUMe, so the tests replace that client.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.AGENT_PASSCODE = 'correct horse battery';
process.env.ALLOWED_ORIGINS = 'https://shop.example, https://www.example.org/';

const { MemoryStore } = await import('../lib/memory-store.js');
const server = await import('../lib/server.js');
const call = await import('../api/visitor/call.js');
const wait = await import('../api/visitor/wait.js');
const visitorEnd = await import('../api/visitor/end.js');
const session = await import('../api/agent/session.js');
const queue = await import('../api/agent/queue.js');
const accept = await import('../api/agent/accept.js');
const agentToken = await import('../api/agent/token.js');
const agentEnd = await import('../api/agent/end.js');

const HOST = 'support.example';
let ipCounter = 0;
let closed = [];

beforeEach(() => {
  server.useStore(new MemoryStore());
  closed = [];
  // The REST client: record closed rooms instead of calling purpleUMe.
  server.purpleume().rooms.close = async (room) => { closed.push(room); };
});

function req(path, { method = 'POST', origin, body, cookie, ip } = {}) {
  const headers = { host: HOST, 'x-forwarded-for': ip ?? `198.51.100.${++ipCounter % 250}` };
  if (origin) headers.origin = origin;
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers['content-type'] = 'application/json';
  return new Request(`http://${HOST}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

async function signIn(name = 'Ana') {
  const res = await session.POST(req('/api/agent/session', { origin: `http://${HOST}`, body: { passcode: 'correct horse battery', name } }));
  assert.equal(res.status, 200);
  return res.headers.get('set-cookie').split(';')[0];
}

async function newVisitor(origin = 'https://shop.example', name = 'Visitor One') {
  const res = await call.POST(req('/api/visitor/call', { origin, body: { name, page: `${origin}/pricing` } }));
  assert.equal(res.status, 200);
  return res.json();
}

test('the widget works from the allowed origins and from this server, with CORS headers', async () => {
  for (const origin of ['https://shop.example', 'https://www.example.org', `http://${HOST}`]) {
    const pre = await call.OPTIONS(req('/api/visitor/call', { method: 'OPTIONS', origin }));
    assert.equal(pre.status, 204, origin);
    assert.equal(pre.headers.get('access-control-allow-origin'), origin);
    const res = await call.POST(req('/api/visitor/call', { origin, body: {} }));
    assert.equal(res.status, 200, origin);
    assert.equal(res.headers.get('access-control-allow-origin'), origin);
  }
});

test('other origins, and requests without one, are refused without CORS headers', async () => {
  for (const origin of ['https://evil.example', 'https://shop.example.evil.example', 'null', undefined]) {
    const pre = await call.OPTIONS(req('/api/visitor/call', { method: 'OPTIONS', origin }));
    assert.equal(pre.status, 403, String(origin));
    const res = await call.POST(req('/api/visitor/call', { origin, body: {} }));
    assert.equal(res.status, 403, String(origin));
    assert.equal(res.headers.get('access-control-allow-origin'), null);
  }
});

test('visitor waits, an agent answers, both get a token for the same room only', async () => {
  const v = await newVisitor();
  const w1 = await (await wait.POST(req('/api/visitor/wait', { origin: 'https://shop.example', body: v }))).json();
  assert.deepEqual(w1, { status: 'waiting', position: 1 });

  const cookie = await signIn('Ana');
  const q = await (await queue.GET(req('/api/agent/queue', { method: 'GET', cookie }))).json();
  assert.equal(q.waiting.length, 1);
  assert.equal(q.waiting[0].name, 'Visitor One');
  assert.equal(q.waiting[0].page, 'https://shop.example/pricing');
  assert.equal(q.waiting[0].id, v.ticket);
  assert.equal(q.waiting[0].key, undefined, 'agents never see the visitor key');

  const a = await accept.POST(req('/api/agent/accept', { origin: `http://${HOST}`, cookie, body: { id: v.ticket } }));
  assert.equal(a.status, 200);
  const agentClaims = decodeToken((await a.json()).token).claims;
  assert.equal(agentClaims.room, `support-${v.ticket}`);
  assert.match(agentClaims.sub, /^agent-[0-9a-f]{24}$/);
  assert.equal(agentClaims.name, 'Ana');
  assert.deepEqual(agentClaims.grants.sources, ['camera', 'microphone', 'screen']);

  const w2 = await (await wait.POST(req('/api/visitor/wait', { origin: 'https://shop.example', body: v }))).json();
  assert.equal(w2.status, 'accepted');
  assert.equal(w2.agentName, 'Ana');
  const visitorClaims = decodeToken(w2.token).claims;
  assert.equal(visitorClaims.room, `support-${v.ticket}`);
  assert.equal(visitorClaims.sub, `visitor-${v.ticket}`);
  assert.deepEqual(visitorClaims.grants.sources, ['camera', 'microphone'], 'visitors cannot share a screen');

  // A second agent is too late.
  const other = await signIn('Ben');
  const late = await accept.POST(req('/api/agent/accept', { origin: `http://${HOST}`, cookie: other, body: { id: v.ticket } }));
  assert.equal(late.status, 409);
  // And cannot get a token for the call.
  const steal = await agentToken.POST(req('/api/agent/token', { origin: `http://${HOST}`, cookie: other, body: { id: v.ticket } }));
  assert.equal(steal.status, 404);
  // The agent who answered can, for reconnecting.
  const again = await agentToken.POST(req('/api/agent/token', { origin: `http://${HOST}`, cookie, body: { id: v.ticket } }));
  assert.equal(decodeToken((await again.json()).token).claims.sub, agentClaims.sub);
});

test('each visitor gets their own room', async () => {
  const a = await newVisitor();
  const b = await newVisitor();
  assert.notEqual(a.ticket, b.ticket);
  const cookie = await signIn();
  const ta = decodeToken((await (await accept.POST(req('/x', { origin: `http://${HOST}`, cookie, body: { id: a.ticket } }))).json()).token).claims.room;
  const tb = decodeToken((await (await accept.POST(req('/x', { origin: `http://${HOST}`, cookie, body: { id: b.ticket } }))).json()).token).claims.room;
  assert.notEqual(ta, tb);
});

test('the visitor key is checked', async () => {
  const v = await newVisitor();
  const wrong = await wait.POST(req('/api/visitor/wait', { origin: 'https://shop.example', body: { ticket: v.ticket, key: 'guess' } }));
  assert.equal(wrong.status, 404);
  // Ending with a wrong key does nothing.
  await visitorEnd.POST(req('/api/visitor/end', { origin: 'https://shop.example', body: { ticket: v.ticket, key: 'guess' } }));
  const w = await (await wait.POST(req('/api/visitor/wait', { origin: 'https://shop.example', body: v }))).json();
  assert.equal(w.status, 'waiting');
});

test('hanging up closes the room; ending a waiting ticket does not call purpleUMe', async () => {
  const waiting = await newVisitor();
  await visitorEnd.POST(req('/api/visitor/end', { origin: 'https://shop.example', body: waiting }));
  assert.deepEqual(closed, []);
  const w = await (await wait.POST(req('/api/visitor/wait', { origin: 'https://shop.example', body: waiting }))).json();
  assert.equal(w.status, 'ended');

  const v = await newVisitor();
  const cookie = await signIn();
  await accept.POST(req('/x', { origin: `http://${HOST}`, cookie, body: { id: v.ticket } }));
  const res = await agentEnd.POST(req('/api/agent/end', { origin: `http://${HOST}`, cookie, body: { id: v.ticket } }));
  assert.equal(res.status, 200);
  assert.deepEqual(closed, [`support-${v.ticket}`]);
  const after = await (await wait.POST(req('/api/visitor/wait', { origin: 'https://shop.example', body: v }))).json();
  assert.equal(after.status, 'ended');
});

test('agent endpoints need the passcode, and refuse other sites', async () => {
  const wrong = await session.POST(req('/api/agent/session', { body: { passcode: 'nope', name: 'X' } }));
  assert.equal(wrong.status, 401);
  assert.equal((await queue.GET(req('/api/agent/queue', { method: 'GET' }))).status, 401);
  assert.equal((await queue.GET(req('/api/agent/queue', { method: 'GET', cookie: 'support-agent=1.2.3.forged' }))).status, 401);

  const cookie = await signIn();
  const cross = await accept.POST(req('/api/agent/accept', { origin: 'https://shop.example', cookie, body: { id: 'x' } }));
  assert.equal(cross.status, 403);
  // A cookie changed by hand (another name) is refused.
  const [k, v] = cookie.split('=');
  const parts = v.split('.');
  parts[2] = Buffer.from('Mallory').toString('base64url');
  assert.equal((await queue.GET(req('/x', { method: 'GET', cookie: `${k}=${parts.join('.')}` }))).status, 401);
});

test('sign-in tries are limited per address', async () => {
  const ip = '192.0.2.200';
  for (let i = 0; i < 10; i++) await session.POST(req('/s', { ip, body: { passcode: 'nope' } }));
  const res = await session.POST(req('/s', { ip, body: { passcode: 'correct horse battery' } }));
  assert.equal(res.status, 429);
});

test('a short AGENT_PASSCODE is a setting error', async () => {
  const saved = process.env.AGENT_PASSCODE;
  process.env.AGENT_PASSCODE = 'short';
  try {
    const res = await session.POST(req('/s', { body: { passcode: 'short' } }));
    assert.equal(res.status, 500);
    assert.match((await res.json()).error, /AGENT_PASSCODE/);
  } finally {
    process.env.AGENT_PASSCODE = saved;
  }
});

test('calls per address are limited, and the page must be on the calling site', async () => {
  const ip = '192.0.2.201';
  for (let i = 0; i < 5; i++) {
    const r = await call.POST(req('/c', { ip, origin: 'https://shop.example', body: { page: 'https://elsewhere.example/x' } }));
    assert.equal(r.status, 200);
  }
  assert.equal((await call.POST(req('/c', { ip, origin: 'https://shop.example', body: {} }))).status, 429);
  const cookie = await signIn();
  const q = await (await queue.GET(req('/q', { method: 'GET', cookie }))).json();
  assert.ok(q.waiting.every((t) => t.page === ''));
});

test('names are cleaned', () => {
  assert.equal(server.clean(' a\nb ', 40), 'a b');
  assert.equal(server.clean('x'.repeat(50), 40).length, 40);
  assert.equal(server.clean(42, 40), '');
});
