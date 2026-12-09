import { test } from 'node:test';
import assert from 'node:assert/strict';

// Made-up secrets; the REST call goes to a fake fetch.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.CRON_SECRET = 'cron-secret-0123456789';
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.KV_REST_API_URL;
let listed = 0;
globalThis.fetch = async (url) => {
  const u = new URL(String(url));
  if (u.pathname !== '/v1/events') return Response.json({ error: { code: 'not_found', message: 'no' } }, { status: 404 });
  listed++;
  if (u.searchParams.get('since') === '2020-01-01T00:00:00.000Z') {
    return Response.json({ error: { code: 'invalid_request', message: 'since is older than 30 days' } }, { status: 400 });
  }
  return Response.json({ data: [], nextCursor: null });
};

const { GET, POST } = await import('../api/catch-up.js');
const req = (path, auth, method = 'GET') =>
  new Request(`http://localhost${path}`, { method, headers: auth ? { authorization: `Bearer ${auth}` } : {} });

test('the catch-up route needs CRON_SECRET before any REST call', async () => {
  assert.equal((await GET(req('/api/catch-up'))).status, 401);
  assert.equal((await POST(req('/api/catch-up', 'wrong-secret-0000000', 'POST'))).status, 401);
  assert.equal(listed, 0);
});

test('with CRON_SECRET it runs and returns what it did', async () => {
  const res = await GET(req('/api/catch-up', process.env.CRON_SECRET));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.pages, 1);
  assert.equal(body.handled, 0);
  assert.equal(listed, 1);
});

test('?since= is checked, and purpleUMe errors are passed on', async () => {
  assert.equal((await GET(req('/api/catch-up?since=yesterday', process.env.CRON_SECRET))).status, 400);
  const res = await GET(req('/api/catch-up?since=2020-01-01T00:00:00Z', process.env.CRON_SECRET));
  assert.equal(res.status, 502);
  assert.equal((await res.json()).error, 'invalid_request');
});

test('without CRON_SECRET it answers 500 and says what to set', async () => {
  delete process.env.CRON_SECRET;
  const res = await GET(req('/api/catch-up', 'anything-at-all-123'));
  assert.equal(res.status, 500);
  assert.match((await res.json()).error, /CRON_SECRET/);
});
