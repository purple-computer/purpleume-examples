import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { decodeToken } from '@purpleume/server';

import { createApp } from '../app.mjs';
import { Tickets } from '../tickets.mjs';

// Made-up values of the right shape: tokens are signed locally, and the REST
// client that closes rooms is replaced.
const apiSecret = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
const agentPasscode = 'correct horse battery';
const closed = [];
const rest = { rooms: { close: async (room) => { closed.push(room); } } };
let server;
let base;
let self; // this server's own origin

before(async () => {
  server = createApp({ apiSecret, agentPasscode, allowedOrigins: 'https://shop.example, https://www.example.org/', rest, tickets: new Tickets(), limitPerMinute: 10_000, callLimit: 10_000, signInLimit: 10_000 }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  self = base;
});
after(() => server.close());
beforeEach(() => { closed.length = 0; });

function call(path, { method = 'POST', origin, body, cookie } = {}) {
  const headers = {};
  if (origin) headers.origin = origin;
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers['content-type'] = 'application/json';
  return fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

async function signIn(name = 'Ana') {
  const res = await call('/api/agent/session', { origin: self, body: { passcode: agentPasscode, name } });
  assert.equal(res.status, 200);
  return res.headers.get('set-cookie').split(';')[0];
}

async function newVisitor(origin = 'https://shop.example', name = 'Visitor One') {
  const res = await call('/api/visitor/call', { origin, body: { name, page: `${origin}/pricing` } });
  assert.equal(res.status, 200);
  return res.json();
}

test('healthz, the demo page, the console, and the widget and SDK for other sites', async () => {
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
  assert.match(await (await fetch(`${base}/`)).text(), /support widget/);
  assert.match(await (await fetch(`${base}/agent`)).text(), /Support console/);
  for (const path of ['/widget.js', '/rtc.js']) {
    const res = await fetch(base + path);
    assert.equal(res.status, 200, path);
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    assert.match(res.headers.get('content-type'), /javascript/);
  }
});

test('the widget works from the allowed origins and from this server, with CORS headers', async () => {
  for (const origin of ['https://shop.example', 'https://www.example.org', self]) {
    const pre = await call('/api/visitor/call', { method: 'OPTIONS', origin });
    assert.equal(pre.status, 204, origin);
    assert.equal(pre.headers.get('access-control-allow-origin'), origin);
    const res = await call('/api/visitor/call', { origin, body: {} });
    assert.equal(res.status, 200, origin);
    assert.equal(res.headers.get('access-control-allow-origin'), origin);
  }
});

test('other sites, and requests without an Origin, are refused', async () => {
  for (const origin of ['https://evil.example', 'null', undefined]) {
    assert.equal((await call('/api/visitor/call', { method: 'OPTIONS', origin })).status, 403, String(origin));
    const res = await call('/api/visitor/call', { origin, body: {} });
    assert.equal(res.status, 403, String(origin));
    assert.equal(res.headers.get('access-control-allow-origin'), null);
  }
});

test('waiting needs the key the widget got', async () => {
  const v = await newVisitor();
  const ok = await call('/api/visitor/wait', { origin: 'https://shop.example', body: v });
  const body = await ok.json();
  assert.equal(body.status, 'waiting');
  // Earlier tests left visitors in the queue: the next one waits behind this one.
  const next = await newVisitor();
  const behind = await (await call('/api/visitor/wait', { origin: 'https://shop.example', body: next })).json();
  assert.equal(behind.position, body.position + 1);
  assert.equal((await call('/api/visitor/wait', { origin: 'https://shop.example', body: { ...v, key: 'guess' } })).status, 404);
});

test('agents sign in with the passcode; the console refuses everyone else', async () => {
  assert.equal((await call('/api/agent/session', { origin: self, body: { passcode: 'wrong' } })).status, 401);
  assert.equal((await call('/api/agent/queue', { method: 'GET' })).status, 401);
  assert.equal((await call('/api/agent/queue', { method: 'GET', cookie: 'support-agent=1.2.3.forged' })).status, 401);
  const cookie = await signIn();
  assert.equal((await call('/api/agent/queue', { method: 'GET', cookie })).status, 200);
  // From another site, even with the cookie: refused.
  assert.equal((await call('/api/agent/accept', { origin: 'https://shop.example', cookie, body: { id: 'x' } })).status, 403);
});

test('one agent answers; both get tokens for the same room, with their own sources', async () => {
  const v = await newVisitor('https://shop.example', 'Kim');
  const ana = await signIn('Ana');
  const bo = await signIn('Bo');
  const { waiting } = await (await call('/api/agent/queue', { method: 'GET', cookie: ana })).json();
  const mine = waiting.find((w) => w.id === v.ticket);
  assert.equal(mine.name, 'Kim');
  assert.equal(mine.page, 'https://shop.example/pricing');

  const res = await call('/api/agent/accept', { origin: self, cookie: ana, body: { id: v.ticket } });
  assert.equal(res.status, 200);
  const answer = await res.json();
  assert.deepEqual(answer.visitor, { name: 'Kim', page: 'https://shop.example/pricing', site: 'https://shop.example' });
  assert.equal((await call('/api/agent/accept', { origin: self, cookie: bo, body: { id: v.ticket } })).status, 409);

  const a = decodeToken(answer.token).claims;
  assert.equal(a.room, `support-${v.ticket}`);
  assert.match(a.sub, /^agent-[0-9a-f]{24}$/);
  assert.equal(a.name, 'Ana');
  assert.deepEqual(a.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: false });

  const w = await (await call('/api/visitor/wait', { origin: 'https://shop.example', body: v })).json();
  assert.equal(w.status, 'accepted');
  assert.equal(w.agentName, 'Ana');
  const c = decodeToken(w.token).claims;
  assert.equal(c.room, a.room);
  assert.equal(c.sub, `visitor-${v.ticket}`);
  assert.deepEqual(c.grants.sources, ['camera', 'microphone']);

  // getToken for the agent: only the agent who answered.
  assert.equal((await call('/api/agent/token', { origin: self, cookie: ana, body: { id: v.ticket } })).status, 200);
  assert.equal((await call('/api/agent/token', { origin: self, cookie: bo, body: { id: v.ticket } })).status, 404);
});

test('hanging up closes the room; leaving the queue does not', async () => {
  const waitingOnly = await newVisitor();
  assert.equal((await call('/api/visitor/end', { origin: 'https://shop.example', body: waitingOnly })).status, 200);
  assert.deepEqual(closed, []);

  const v = await newVisitor();
  const ana = await signIn();
  await call('/api/agent/accept', { origin: self, cookie: ana, body: { id: v.ticket } });
  assert.equal((await call('/api/agent/end', { origin: self, cookie: ana, body: { id: v.ticket } })).status, 200);
  assert.deepEqual(closed, [`support-${v.ticket}`]);
  assert.deepEqual(await (await call('/api/visitor/wait', { origin: 'https://shop.example', body: v })).json(), { status: 'ended' });
});

test('a few calls per address: the sixth in 10 minutes is refused', async () => {
  const strict = createApp({ apiSecret, agentPasscode, rest }).listen(0);
  await new Promise((r) => strict.once('listening', r));
  const url = `http://127.0.0.1:${strict.address().port}`;
  const once = () => fetch(`${url}/api/visitor/call`, { method: 'POST', headers: { origin: url, 'content-type': 'application/json' }, body: '{}' });
  try {
    for (let i = 0; i < 5; i++) assert.equal((await once()).status, 200);
    assert.equal((await once()).status, 429);
  } finally {
    strict.close();
  }
});

test('without the settings, healthz works and the API says what to set', async () => {
  for (const [config, want] of [
    [{ apiSecret: '', agentPasscode }, /PURPLEUME_API_SECRET/],
    [{ apiSecret, agentPasscode: 'short' }, /AGENT_PASSCODE/],
  ]) {
    const bare = createApp(config).listen(0);
    await new Promise((r) => bare.once('listening', r));
    const url = `http://127.0.0.1:${bare.address().port}`;
    try {
      assert.equal((await fetch(`${url}/healthz`)).status, 200);
      const res = await fetch(`${url}/api/agent/session`);
      assert.equal(res.status, 500);
      assert.match((await res.json()).error, want);
    } finally {
      bare.close();
    }
  }
});
