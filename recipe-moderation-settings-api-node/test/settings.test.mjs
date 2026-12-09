import { test } from 'node:test';
import assert from 'node:assert/strict';

// A made-up secret of the right shape. The REST calls go to a fake fetch that
// keeps the "live" settings in memory, so nothing is sent to purpleUMe.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.ADMIN_PASSCODE = 'correct horse battery';

let live;
const calls = [];
function resetLive() {
  // A category never set comes back without a value.
  live = { enabled: false, mode: 'auto', actions: { sexual: 'blur' }, thresholds: { sexual: 0.8 }, failMode: 'open', allowTokenOverride: false, allowRemoteProcessing: true };
}
resetLive();
globalThis.fetch = async (url, init = {}) => {
  const method = init.method ?? 'GET';
  const body = init.body ? JSON.parse(init.body) : undefined;
  calls.push({ path: new URL(String(url)).pathname, method, body });
  if (method === 'PATCH') {
    if (body.mode === 'fixed') return Response.json({ error: { code: 'invalid_request', message: 'fixed mode needs a paid plan' } }, { status: 400 });
    live = { ...live, ...body, actions: { ...live.actions, ...body.actions } };
  }
  return Response.json(live);
};

const { GET, POST } = await import('../api/settings.js');
const { changes, parseForm, view } = await import('../lib/settings.js');

let n = 0;
function req(method, body, passcode = 'correct horse battery') {
  return new Request('http://localhost/api/settings', {
    method,
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `198.51.100.${++n}`, ...(passcode ? { authorization: `Bearer ${passcode}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const loaded = () => view(live);

test('a missing or wrong passcode is refused before any REST call', async () => {
  calls.length = 0;
  assert.equal((await GET(req('GET', undefined, null))).status, 401);
  assert.equal((await GET(req('GET', undefined, 'wrong passcode'))).status, 401);
  assert.equal((await POST(req('POST', { base: loaded(), next: loaded() }, 'wrong passcode'))).status, 401);
  assert.equal(calls.length, 0);
});

test('reading fills in the documented defaults', async () => {
  resetLive();
  const res = await GET(req('GET'));
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).settings, {
    enabled: false,
    mode: 'auto',
    actions: { sexual: 'blur', violence: 'notify', dangerous: 'notify' },
  });
});

test('only the fields that differ are sent', async () => {
  resetLive();
  calls.length = 0;
  const base = loaded();
  const next = { ...base, actions: { ...base.actions, violence: 'block' } };
  const res = await POST(req('POST', { base, next }));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.changes, { actions: { violence: 'block' } });
  assert.equal(body.settings.actions.violence, 'block');
  const patches = calls.filter((c) => c.method === 'PATCH');
  assert.equal(patches.length, 1);
  assert.equal(patches[0].path, '/v1/moderation/settings');
  assert.deepEqual(patches[0].body, { actions: { violence: 'block' } });
  // Settings the page does not edit were not touched.
  assert.equal(live.failMode, 'open');
  assert.deepEqual(live.thresholds, { sexual: 0.8 });
});

test('saving the same values sends nothing', async () => {
  resetLive();
  calls.length = 0;
  const res = await POST(req('POST', { base: loaded(), next: loaded() }));
  assert.deepEqual((await res.json()).changes, {});
  assert.equal(calls.filter((c) => c.method === 'PATCH').length, 0);
});

test('a field someone else changed meanwhile is not overwritten', async () => {
  resetLive();
  const base = loaded();
  live.actions = { ...live.actions, sexual: 'block' }; // another admin, in the dashboard
  calls.length = 0;
  const res = await POST(req('POST', { base, next: { ...base, actions: { ...base.actions, sexual: 'notify' } } }));
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.match(body.error, /actions\.sexual/);
  assert.equal(body.settings.actions.sexual, 'block', 'the page gets the live values');
  assert.equal(calls.filter((c) => c.method === 'PATCH').length, 0);
});

test('a change to another field still goes through', async () => {
  resetLive();
  const base = loaded();
  live.actions = { ...live.actions, sexual: 'block' };
  // The admin changed only dangerous; the save keeps the other admin's sexual.
  const res = await POST(req('POST', { base, next: { ...base, actions: { ...base.actions, sexual: 'block', dangerous: 'blur' } } }));
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).changes, { actions: { dangerous: 'blur' } });
  assert.equal(live.actions.sexual, 'block');
});

test('purpleUMe refusing a value is passed on', async () => {
  resetLive();
  const base = loaded();
  const res = await POST(req('POST', { base, next: { ...base, mode: 'fixed' } }));
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'invalid_request');
});

test('the form is checked', () => {
  const ok = { enabled: true, mode: 'auto', actions: { sexual: 'blur', violence: 'notify', dangerous: 'notify' } };
  assert.ok(!parseForm(ok).error);
  assert.ok(parseForm({ ...ok, enabled: 'yes' }).error);
  assert.ok(parseForm({ ...ok, mode: 'often' }).error);
  assert.ok(parseForm({ ...ok, actions: { ...ok.actions, sexual: 'ban' } }).error);
  assert.ok(parseForm({ ...ok, actions: { sexual: 'blur' } }).error);
  assert.ok(parseForm(null).error);
  assert.deepEqual(changes(ok, { ...ok, enabled: false, mode: 'fixed' }), { enabled: false, mode: 'fixed' });
});

test('without the passcode setting it answers 500 and says what to set', async () => {
  const saved = process.env.ADMIN_PASSCODE;
  delete process.env.ADMIN_PASSCODE;
  try {
    const res = await GET(req('GET'));
    assert.equal(res.status, 500);
    assert.match((await res.json()).error, /ADMIN_PASSCODE/);
  } finally {
    process.env.ADMIN_PASSCODE = saved;
  }
});
