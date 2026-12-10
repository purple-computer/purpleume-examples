import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.HOST_PASSCODE = 'studio door 42 open';
process.env.SHOW_ROOM = 'shop-test';

const { MemoryKv, setKv } = await import('../lib/kv.mjs');
const { setRest } = await import('../lib/purpleume.mjs');
const { handle, TOKEN_TTL } = await import('../lib/routes.mjs');
const { signSession } = await import('../lib/session.mjs');

const host = { id: 'h1', name: 'Hana', role: 'host' };
const viewer = { id: 'v1', name: 'Vic', role: 'viewer' };
let closed;

beforeEach(() => {
  setKv(new MemoryKv());
  closed = [];
  setRest({ rooms: { close: async (room) => void closed.push(room) } });
});

function call(path, who, body, method = body === undefined && path.startsWith('/api/feed') ? 'GET' : 'POST') {
  const headers = { 'content-type': 'application/json' };
  if (who) headers.authorization = `Bearer ${typeof who === 'string' ? who : signSession(who)}`;
  return handle(new Request(`http://127.0.0.1:3001${path}`, { method, headers, body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined }));
}
const claims = (token) => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());

test('join: the host passcode makes a host, no passcode a viewer', async () => {
  const h = await (await call('/api/join', null, { name: 'Hana', passcode: 'studio door 42 open' })).json();
  assert.equal(h.role, 'host');
  assert.match(h.identity, /^host-[0-9a-f]{12}$/);
  assert.equal(h.products.length, 3);
  const v = await (await call('/api/join', null, { name: 'Vic' })).json();
  assert.equal(v.role, 'viewer');
  assert.deepEqual(v.products, []);
  assert.equal((await call('/api/join', null, { name: 'Eve', passcode: 'guess' })).status, 403);
  assert.equal((await call('/api/join', null, { name: ' ' })).status, 400);
});

test('join: a passcode shorter than 12 characters lets nobody host', async () => {
  const saved = process.env.HOST_PASSCODE;
  process.env.HOST_PASSCODE = 'short';
  try {
    assert.equal((await call('/api/join', null, { name: 'Hana', passcode: 'short' })).status, 403);
  } finally {
    process.env.HOST_PASSCODE = saved;
  }
});

test('join: more than ten wrong passcodes from one address wait', async () => {
  const req = () => handle(new Request('http://x/api/join', { method: 'POST', headers: { 'x-forwarded-for': '203.0.113.9' }, body: JSON.stringify({ name: 'Eve', passcode: 'wrong passcode!' }) }));
  for (let i = 0; i < 10; i++) assert.equal((await req()).status, 403);
  assert.equal((await req()).status, 429);
});

test('token: the host publishes camera and microphone, viewers only watch', async () => {
  const h = claims((await (await call('/api/token', host)).json()).token);
  assert.equal(h.room, 'shop-test');
  assert.equal(h.sub, 'host-h1');
  assert.equal(h.name, 'Hana');
  assert.deepEqual(h.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false });
  assert.equal(h.exp - h.iat, TOKEN_TTL);
  const v = claims((await (await call('/api/token', viewer)).json()).token);
  assert.equal(v.sub, 'viewer-v1');
  assert.deepEqual(v.grants, { publish: false, subscribe: true, sources: [], message: false });
});

test('no session, a forged one, or a viewer session edited to host: 401', async () => {
  assert.equal((await call('/api/token', null)).status, 401);
  assert.equal((await call('/api/token', 'abc.def')).status, 401);
  const [body, mac] = signSession(viewer).split('.');
  const edited = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), role: 'host' })).toString('base64url');
  assert.equal((await call('/api/token', `${edited}.${mac}`)).status, 401);
});

test('Show now: host only, the card from the catalog, on the next feed', async () => {
  assert.equal((await call('/api/show', viewer, { productId: 'mug' })).status, 403);
  assert.equal((await call('/api/show', host, { productId: 'nope' })).status, 404);
  const { card } = await (await call('/api/show', host, { productId: 'tray' })).json();
  assert.deepEqual(card, { id: 'tray', name: 'Walnut serving tray', price: 4500, currency: 'usd', stock: 8, sold: 0 });
  const feed = await (await call('/api/feed', viewer)).json();
  assert.equal(feed.card.id, 'tray');
  assert.deepEqual(feed.shown.map((c) => c.id), ['tray']);
  assert.equal(feed.ended, false);
});

test('comments: everyone writes, the feed returns those after `after`, the host pins', async () => {
  const a = (await (await call('/api/comment', viewer, { text: '  Is it dishwasher safe?\u0000 ' })).json()).comment;
  assert.equal(a.text, 'Is it dishwasher safe?');
  assert.equal(a.identity, 'viewer-v1');
  const b = (await (await call('/api/comment', host, { text: 'Yes!' })).json()).comment;
  const feed = await (await call(`/api/feed?after=${a.id}`, viewer)).json();
  assert.deepEqual(feed.comments.map((c) => c.id), [b.id]);
  assert.equal((await call('/api/pin', viewer, { commentId: a.id })).status, 403);
  assert.equal((await (await call('/api/pin', host, { commentId: a.id })).json()).pinned.text, 'Is it dishwasher safe?');
  assert.equal((await (await call('/api/feed', viewer)).json()).pinned.from, 'Vic');
  assert.equal((await call('/api/comment', viewer, { text: '' })).status, 400);
});

test('Buy: only the product on screen, the stock goes down, ten buyers for eight trays', async () => {
  await call('/api/show', host, { productId: 'tray' });
  assert.equal((await call('/api/buy', viewer, { productId: 'mug' })).status, 409);
  const results = await Promise.all(Array.from({ length: 10 }, (_, i) => call('/api/buy', { id: `b${i}`, name: 'B', role: 'viewer' }, { productId: 'tray' })));
  assert.equal(results.filter((r) => r.status === 200).length, 8);
  assert.equal(results.filter((r) => r.status === 409).length, 2);
  const feed = await (await call('/api/feed', viewer)).json();
  assert.equal(feed.card.stock, 0);
  assert.equal(feed.card.sold, 8);
});

test('End show: host only, closes the room, and the next show starts clean', async () => {
  await call('/api/show', host, { productId: 'mug' });
  assert.equal((await call('/api/end', viewer)).status, 403);
  assert.equal((await call('/api/end', host)).status, 200);
  assert.deepEqual(closed, ['shop-test']);
  const feed = await (await call('/api/feed', viewer)).json();
  assert.equal(feed.ended, true);
  assert.deepEqual(feed.shown.map((c) => c.id), ['mug']);
  // The host's next token starts a new show in the same room.
  await call('/api/token', host);
  const next = await (await call('/api/feed', viewer)).json();
  assert.equal(next.ended, false);
  assert.equal(next.card, null);
});

test('End show when the room is already empty', async () => {
  setRest({ rooms: { close: async () => { throw Object.assign(new Error('no room'), { code: 'not_found' }); } } });
  assert.equal((await call('/api/end', host)).status, 200);
});

test('without the secret: a 500 that says what to set', async () => {
  const saved = process.env.PURPLEUME_API_SECRET;
  delete process.env.PURPLEUME_API_SECRET;
  try {
    const res = await call('/api/join', null, { name: 'Vic' });
    assert.equal(res.status, 500);
    assert.match((await res.json()).error, /PURPLEUME_API_SECRET/);
  } finally {
    process.env.PURPLEUME_API_SECRET = saved;
  }
});

test('unknown routes: 404', async () => {
  assert.equal((await call('/api/nope', viewer)).status, 404);
});
