// @vitest-environment node
import { afterEach, describe, expect, test, vi } from 'vitest';

process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.DEMO_PASSCODE = 'demo passcode 2026';
const PASS = 'demo passcode 2026';
const settingsFn = await import('../api/settings.js');
const incidentsFn = await import('../api/incidents.js');
const { setRest } = await import('../api/_rest.js');

let n = 0;
function request(path, body) {
  return new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `192.0.2.${++n % 250}` },
    body: JSON.stringify(body),
  });
}

// A stand-in for the REST client: the project's settings in memory.
function fakeRest(start) {
  let s = structuredClone(start);
  const updates = [];
  const incidents = [];
  const client = {
    moderation: {
      getSettings: vi.fn(async () => structuredClone(s)),
      updateSettings: vi.fn(async (patch) => {
        updates.push(patch);
        s = { ...s, actions: { ...s.actions, ...patch.actions } };
        return structuredClone(s);
      }),
      listIncidents: vi.fn(async () => ({ data: incidents, nextCursor: null })),
    },
  };
  return { client, updates, incidents };
}
const START = { enabled: false, mode: 'auto', actions: { sexual: 'block' }, failMode: 'open', allowTokenOverride: false, allowRemoteProcessing: false };

afterEach(() => vi.restoreAllMocks());

describe('POST /api/settings', () => {
  test('reads the actions; absent categories are notify', async () => {
    setRest(fakeRest(START).client);
    const body = await (await settingsFn.POST(request('/api/settings', { passcode: PASS }))).json();
    expect(body.settings).toEqual({ enabled: false, mode: 'auto', failMode: 'open', actions: { sexual: 'block', violence: 'notify', dangerous: 'notify' } });
  });

  test('sets one action for every category and changes nothing else', async () => {
    const fake = fakeRest(START);
    setRest(fake.client);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const res = await settingsFn.POST(request('/api/settings', { passcode: PASS, action: 'blur' }));
    expect(res.status).toBe(200);
    expect(fake.updates).toEqual([{ actions: { sexual: 'blur', violence: 'blur', dangerous: 'blur' } }]);
    const body = await res.json();
    expect(body.settings.actions).toEqual({ sexual: 'blur', violence: 'blur', dangerous: 'blur' });
    expect(body.before.actions.sexual).toBe('block');
  });

  test('disconnect and unknown actions are refused; so is a wrong passcode', async () => {
    const fake = fakeRest(START);
    setRest(fake.client);
    for (const action of ['disconnect', 'BLUR', '', 1]) {
      expect((await settingsFn.POST(request('/api/settings', { passcode: PASS, action }))).status).toBe(400);
    }
    expect((await settingsFn.POST(request('/api/settings', { passcode: 'guess', action: 'blur' }))).status).toBe(403);
    expect((await settingsFn.POST(request('/api/settings', {}))).status).toBe(403);
    expect(fake.updates).toEqual([]);
  });
});

describe('POST /api/incidents', () => {
  test("lists the room's incidents, newest first, as the page shows them", async () => {
    const fake = fakeRest(START);
    fake.incidents.push({
      id: 'inc_1', createdAt: '2026-12-09T10:00:00Z', region: 'global', room: { name: 'demo-1' },
      participant: { identity: 'sender-1' }, track: { source: 'camera' }, category: 'violence', score: 0.91, action: 'blur',
    });
    setRest(fake.client);
    const body = await (await incidentsFn.POST(request('/api/incidents', { passcode: PASS, room: 'Demo-1' }))).json();
    expect(fake.client.moderation.listIncidents).toHaveBeenCalledWith({ room: 'demo-1', limit: incidentsFn.LIMIT });
    expect(body.incidents).toEqual([{ id: 'inc_1', at: '2026-12-09T10:00:00Z', identity: 'sender-1', source: 'camera', category: 'violence', score: 0.91, action: 'blur' }]);
  });

  test('the room and the passcode are checked', async () => {
    setRest(fakeRest(START).client);
    expect((await incidentsFn.POST(request('/api/incidents', { passcode: PASS, room: 'x' }))).status).toBe(400);
    expect((await incidentsFn.POST(request('/api/incidents', { room: 'demo-1' }))).status).toBe(403);
  });
});
