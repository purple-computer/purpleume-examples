import { test } from 'node:test';
import assert from 'node:assert/strict';

// A made-up secret of the right shape. The REST calls go to a fake fetch that
// keeps the "live" settings in memory, so nothing is sent to purpleUMe.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.ADMIN_PASSCODE = 'correct horse battery';

let live;
const calls = [];
function resetLive() {
  // What a new project returns: categories never set are absent.
  live = { enabled: false, mode: 'auto', actions: { dangerous: 'notify' }, thresholds: { dangerous: 0.8 }, sources: ['camera', 'screen'], failMode: 'open', allowTokenOverride: false, allowRemoteProcessing: true, allowExternalProcessing: true };
}
resetLive();
globalThis.fetch = async (url, init = {}) => {
  const method = init.method ?? 'GET';
  const body = init.body ? JSON.parse(init.body) : undefined;
  calls.push({ path: new URL(String(url)).pathname, method, body });
  if (method === 'PATCH') {
    if (body.mode === 'fixed') return Response.json({ error: { code: 'invalid_request', message: 'fixed mode needs a paid plan' } }, { status: 400 });
    live = { ...live, ...body, actions: { ...live.actions, ...body.actions }, thresholds: { ...live.thresholds, ...body.thresholds } };
  }
  return Response.json(live);
};

const { GET, POST } = await import('../api/presets.js');
const { diff, PRESETS, toPatch, view } = await import('../lib/presets.js');

let n = 0;
function req(method, body, passcode = 'correct horse battery') {
  return new Request('http://localhost/api/presets', {
    method,
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `198.51.100.${++n}`, ...(passcode ? { authorization: `Bearer ${passcode}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const patches = () => calls.filter((c) => c.method === 'PATCH');

test('a missing or wrong passcode is refused before any REST call', async () => {
  calls.length = 0;
  assert.equal((await GET(req('GET', undefined, null))).status, 401);
  assert.equal((await POST(req('POST', { preset: 'class', base: view(live) }, 'wrong passcode'))).status, 401);
  assert.equal(calls.length, 0);
});

test('GET shows, for each preset, what applying it would change', async () => {
  resetLive();
  const res = await GET(req('GET'));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.live.actions, { sexual: 'notify', violence: 'notify', dangerous: 'notify' }, 'documented defaults filled in');
  assert.deepEqual(body.presets.map((p) => p.name), ['random-chat', 'broadcast', 'class']);
  const chat = body.presets[0].changes;
  assert.deepEqual(chat.find((c) => c.field === 'actions.sexual'), { field: 'actions.sexual', before: 'notify', after: 'disconnect' });
  assert.deepEqual(chat.find((c) => c.field === 'thresholds.sexual'), { field: 'thresholds.sexual', before: 0.8, after: 0.7 });
  assert.ok(!chat.some((c) => c.field === 'sources' || c.field === 'mode'), 'equal fields are not listed');
});

test('applying a preset sends only the differing fields in one PATCH', async () => {
  resetLive();
  calls.length = 0;
  const res = await POST(req('POST', { preset: 'broadcast', base: view(live) }));
  assert.equal(res.status, 200);
  assert.equal(patches().length, 1);
  assert.equal(patches()[0].path, '/v1/moderation/settings');
  assert.deepEqual(patches()[0].body, {
    enabled: true,
    failMode: 'closed',
    actions: { sexual: 'block', violence: 'block' },
  });
  // The processing options are not the preset's business.
  assert.equal(live.allowRemoteProcessing, true);
  assert.equal(live.allowExternalProcessing, true);
  assert.deepEqual(diff(live, PRESETS.broadcast.settings), [], 'the project now matches');
});

test('applying the preset the project already has sends nothing', async () => {
  resetLive();
  await POST(req('POST', { preset: 'class', base: view(live) }));
  calls.length = 0;
  const res = await POST(req('POST', { preset: 'class', base: view(live) }));
  assert.deepEqual((await res.json()).changes, []);
  assert.equal(patches().length, 0);
});

test('a field someone else changed meanwhile is not overwritten', async () => {
  resetLive();
  const base = view(live);
  live.failMode = 'closed'; // another admin, in the dashboard
  live.actions = { ...live.actions, sexual: 'blur' };
  calls.length = 0;
  const res = await POST(req('POST', { preset: 'class', base }));
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.match(body.error, /failMode/);
  assert.match(body.error, /actions\.sexual/);
  assert.equal(body.settings.failMode, 'closed', 'the page gets the live values');
  assert.equal(patches().length, 0);
});

test('a change elsewhere does not block the preset', async () => {
  resetLive();
  const base = view(live);
  live.allowTokenOverride = true; // not a field of any preset
  const res = await POST(req('POST', { preset: 'random-chat', base }));
  assert.equal(res.status, 200);
  assert.equal(live.allowTokenOverride, true);
});

test('an unknown preset or a missing base is refused', async () => {
  calls.length = 0;
  assert.equal((await POST(req('POST', { preset: 'casino', base: view(live) }))).status, 400);
  assert.equal((await POST(req('POST', { preset: 'class' }))).status, 400);
  assert.equal(patches().length, 0);
});

test('purpleUMe refusing a value is passed on', async () => {
  resetLive();
  const saved = PRESETS.broadcast.settings.mode;
  PRESETS.broadcast.settings.mode = 'fixed'; // a Free project cannot save it
  try {
    const res = await POST(req('POST', { preset: 'broadcast', base: view(live) }));
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error, 'invalid_request');
  } finally {
    PRESETS.broadcast.settings.mode = saved;
  }
});

test('every preset uses only values the API accepts', () => {
  for (const [name, p] of Object.entries(PRESETS)) {
    const s = p.settings;
    assert.equal(typeof s.enabled, 'boolean', name);
    assert.ok(['auto', 'fixed'].includes(s.mode), name);
    assert.ok(['open', 'closed'].includes(s.failMode), name);
    for (const c of ['sexual', 'violence', 'dangerous']) {
      assert.ok(['notify', 'blur', 'block', 'disconnect'].includes(s.actions[c]), `${name} ${c}`);
      assert.ok(s.thresholds[c] >= 0.5 && s.thresholds[c] <= 0.99, `${name} ${c}`);
    }
    assert.ok(s.sources.length && s.sources.every((x) => x === 'camera' || x === 'screen'), name);
  }
});

test('toPatch keeps the categories apart', () => {
  const from = { enabled: true, actions: { sexual: 'block' }, failMode: 'open' };
  const to = { enabled: true, actions: { sexual: 'block', violence: 'blur' }, thresholds: { dangerous: 0.9 }, failMode: 'open' };
  assert.deepEqual(toPatch(diff(from, to), to), { actions: { violence: 'blur' }, thresholds: { dangerous: 0.9 } });
});
