import assert from 'node:assert/strict';
import { test } from 'node:test';

// Made-up secrets of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.CONSULTANT_PASSCODE = 'reader passcode for tests';
process.env.PRICE_PER_MINUTE = '150';

const { app, setDeps, setStore } = await import('../lib/app.ts');
const { MemoryStore } = await import('../lib/memory-store.ts');
const { seal } = await import('../lib/session.ts');
const { pendingReading, READING_ID } = await import('./helpers.ts');

const closed: string[] = [];
setDeps({ closeRoom: async (room) => void closed.push(room), settle: async () => 'released' });

function call(method: string, path: string, session?: string, body?: unknown): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (session) headers.authorization = `Bearer ${session}`;
  return app(new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
}
const claims = (token: string): Record<string, any> => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());

test('GET /healthz answers 200, and /return only links back to the app', async () => {
  assert.equal((await call('GET', '/healthz')).status, 200);
  assert.match(await (await call('GET', `/return?reading=${READING_ID}`)).text(), new RegExp(`fortunetelling://reading/${READING_ID}`));
});

test('the reader signs in and says it is available; clients see it in the status', async () => {
  setStore(new MemoryStore());
  assert.equal((await call('POST', '/api/reader/sign-in', undefined, { passcode: 'wrong' })).status, 401);
  const { session } = await (await call('POST', '/api/reader/sign-in', undefined, { passcode: 'reader passcode for tests' })).json();
  assert.equal((await (await call('GET', '/api/status')).json()).readerAvailable, false);
  assert.equal((await call('POST', '/api/reader/availability', undefined, { available: true })).status, 401);
  await call('POST', '/api/reader/availability', session, { available: true });
  const status = await (await call('GET', '/api/status')).json();
  assert.equal(status.readerAvailable, true);
  assert.equal(status.pricePerMinute, 150);
  assert.deepEqual(status.choices, [10, 20, 30]);
});

test('no token before the hold, a token after it, and none after the end', async () => {
  const store = new MemoryStore();
  setStore(store);
  await store.create(pendingReading({ clientId: 'c-00000000-0000-4000-8000-000000000001' }));
  const client = seal({ role: 'client', id: 'c-00000000-0000-4000-8000-000000000001' });
  const stranger = seal({ role: 'client', id: 'c-00000000-0000-4000-8000-000000000002' });
  const reader = seal({ role: 'reader' });
  const base = `/api/readings/${READING_ID}`;

  assert.equal((await call('GET', base, stranger)).status, 404);
  assert.equal((await call('POST', `${base}/token`, client)).status, 403);

  await store.authorize(READING_ID, 'pi_test_1', Date.now());
  const c = claims((await (await call('POST', `${base}/token`, client)).json()).token);
  assert.equal(c.room, `reading-${READING_ID}`);
  assert.equal(c.sub, 'client');
  assert.equal(c.name, 'Ana');
  assert.equal(claims((await (await call('POST', `${base}/token`, reader)).json()).token).sub, 'reader');

  closed.length = 0;
  assert.deepEqual(await (await call('POST', `${base}/end`, client)).json(), { ended: true });
  assert.deepEqual(closed, [`reading-${READING_ID}`]);
  assert.equal((await call('POST', `${base}/token`, client)).status, 409);
  assert.equal((await (await call('GET', base, client)).json()).ended, true);
});

test('a reading needs a name and one of the lengths, and an available reader', async () => {
  setStore(new MemoryStore());
  process.env.STRIPE_SECRET_KEY = 'sk_test_x';
  assert.equal((await call('POST', '/api/readings', undefined, { name: ' ', minutes: 10 })).status, 400);
  assert.equal((await call('POST', '/api/readings', undefined, { name: 'Ana', minutes: 7 })).status, 400);
  assert.equal((await call('POST', '/api/readings', undefined, { name: 'Ana', minutes: 10 })).status, 409);
});

test('webhooks without their secret are a setting error', async () => {
  delete process.env.PURPLEUME_WEBHOOK_SECRET;
  const res = await call('POST', '/api/webhooks/purpleume', undefined, {});
  assert.equal(res.status, 500);
  assert.match((await res.json()).error, /PURPLEUME_WEBHOOK_SECRET/);
});
