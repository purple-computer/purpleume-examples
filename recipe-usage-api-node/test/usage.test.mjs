import { test } from 'node:test';
import assert from 'node:assert/strict';

// A made-up secret of the right shape. The REST calls go to a fake fetch, so
// nothing is sent to purpleUMe.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.ADMIN_PASSCODE = 'correct horse battery';

const REPORT = {
  from: '2026-12-01',
  to: '2026-12-02',
  granularity: 'day',
  data: [
    { period: '2026-12-01', participantMinutes: 120, moderationMinutes: 30 },
    { period: '2026-12-02', participantMinutes: 45, moderationMinutes: 0 },
  ],
  totals: { participantMinutes: 165, moderationMinutes: 30 },
  freeTier: {
    periodStart: '2026-11-20T00:00:00Z', periodEnd: '2026-12-20T00:00:00Z', plan: 'free',
    usedUsd: '0.50', allowanceUsd: '100.00', baseAllowanceUsd: '50.00', alphaCreditUsd: '50.00', allowanceExceeded: false,
  },
};
const calls = [];
// The client keeps the fetch it was made with, so the tests change what this one does.
let failWith = null;
globalThis.fetch = async (url, init = {}) => {
  if (failWith) return Response.json(failWith.body, { status: failWith.status });
  const u = new URL(String(url));
  calls.push({ method: init.method ?? 'GET', path: u.pathname, query: Object.fromEntries(u.searchParams), auth: new Headers(init.headers).get('authorization') });
  if (u.pathname === '/v1/usage') return Response.json({ ...REPORT, from: u.searchParams.get('from'), to: u.searchParams.get('to'), granularity: u.searchParams.get('granularity') });
  return Response.json({ error: { code: 'not_found', message: 'no' } }, { status: 404 });
};

const { GET, dateRange, readUsage, clearCache, CACHE_MS, MAX_DAYS } = await import('../api/usage.js');

let n = 0;
function req(path, passcode = 'correct horse battery') {
  const headers = { 'x-forwarded-for': `198.51.100.${++n}` };
  if (passcode) headers.authorization = `Bearer ${passcode}`;
  return new Request(`http://localhost${path}`, { headers });
}

test('a missing or wrong passcode is refused before any REST call', async () => {
  calls.length = 0;
  assert.equal((await GET(req('/api/usage', null))).status, 401);
  assert.equal((await GET(req('/api/usage', 'wrong passcode!!'))).status, 401);
  assert.equal(calls.length, 0);
});

test('the range defaults to the last 30 days, and bad ranges are refused', () => {
  const now = Date.parse('2026-12-09T12:00:00Z');
  assert.deepEqual(dateRange(new URLSearchParams(), now), { from: '2026-11-10', to: '2026-12-09', granularity: 'day' });
  assert.match(dateRange(new URLSearchParams('from=2026-12-05&to=2026-12-01'), now).error, /after/);
  assert.match(dateRange(new URLSearchParams('from=2026-01-01&to=2026-12-01'), now).error, new RegExp(String(MAX_DAYS)));
  assert.match(dateRange(new URLSearchParams('from=yesterday'), now).error, /YYYY-MM-DD/);
  assert.match(dateRange(new URLSearchParams('granularity=week'), now).error, /granularity/);
});

test('GET /v1/usage with the API key, shaped for the page', async () => {
  clearCache();
  calls.length = 0;
  const res = await GET(req('/api/usage?from=2026-12-01&to=2026-12-02'));
  assert.equal(res.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, '/v1/usage');
  assert.deepEqual(calls[0].query, { from: '2026-12-01', to: '2026-12-02', granularity: 'day' });
  assert.equal(calls[0].auth, `Bearer ${process.env.PURPLEUME_API_SECRET}`);
  const body = await res.json();
  assert.equal(body.rows.length, 2);
  assert.deepEqual(body.totals, { participantMinutes: 165, moderationMinutes: 30 });
  assert.equal(body.freeTier.usedUsd, '0.50');
  assert.equal(body.freeTier.betaCreditUsd, '50.00');
  assert.equal(body.freeTier.plan, 'free');
});

test('answers are cached for 5 minutes per range', async () => {
  clearCache();
  calls.length = 0;
  const range = { from: '2026-12-01', to: '2026-12-02', granularity: 'month' };
  const t = 1_000_000;
  await readUsage(range, t);
  await readUsage(range, t + CACHE_MS - 1);
  assert.equal(calls.length, 1);
  await readUsage(range, t + CACHE_MS);
  assert.equal(calls.length, 2);
  await readUsage({ ...range, granularity: 'day' }, t + CACHE_MS);
  assert.equal(calls.length, 3);
});

test('the CSV has one line per row', async () => {
  clearCache();
  const res = await GET(req('/api/usage?from=2026-12-01&to=2026-12-02&format=csv'));
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-disposition'), /purpleume-usage-2026-12-01-2026-12-02\.csv/);
  assert.equal(await res.text(), 'period,participant_minutes,moderation_minutes\n2026-12-01,120,30\n2026-12-02,45,0\n');
});

test('purpleUMe errors are passed on with their code', async () => {
  clearCache();
  failWith = { status: 401, body: { error: { code: 'unauthorized', message: 'invalid API key' } } };
  try {
    const res = await GET(req('/api/usage?from=2026-11-01&to=2026-11-02'));
    assert.equal(res.status, 401);
    assert.match((await res.json()).error, /^unauthorized/);
  } finally {
    failWith = null;
  }
});

test('without the settings it answers 500 and says what to set', async () => {
  const saved = process.env.ADMIN_PASSCODE;
  delete process.env.ADMIN_PASSCODE;
  try {
    const res = await GET(req('/api/usage'));
    assert.equal(res.status, 500);
    assert.match((await res.json()).error, /ADMIN_PASSCODE/);
  } finally {
    process.env.ADMIN_PASSCODE = saved;
  }
});
