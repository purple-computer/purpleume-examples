import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { ApiError } from '@purpleume/server';

import { buildApp, ConfigError } from '../lib/app.js';

const PASSCODE = 'correct-horse-battery';
const auth = { authorization: `Bearer ${PASSCODE}` };

// A stand-in for PurpleumeClient that records the calls.
function fakeClient() {
  const calls = [];
  return {
    calls,
    moderation: {
      getSettings: async () => (calls.push(['getSettings']), { enabled: true, failMode: 'open', actions: {} }),
      updateSettings: async (patch) => (calls.push(['updateSettings', patch]), { enabled: true, failMode: patch.failMode ?? 'open', actions: {} }),
      listIncidents: async (q) => (calls.push(['listIncidents', q]), { data: [{ id: 'inc_1' }], nextCursor: 'next' }),
    },
    participants: {
      remove: async (room, identity, params) => {
        calls.push(['remove', room, identity, params]);
        if (identity === 'gone') throw new ApiError({ status: 404, code: 'not_found', message: 'participant not found' });
      },
    },
  };
}

function app(client = fakeClient(), passcode = PASSCODE) {
  return { client, app: buildApp({ client: () => client, passcode }) };
}

test('/healthz answers without the passcode', async () => {
  const { app: a } = app();
  const res = await a.inject({ url: '/healthz' });
  assert.equal(res.statusCode, 200);
});

test('every other route needs the passcode', async () => {
  const { app: a, client } = app();
  for (const [method, url] of [['GET', '/moderation/settings'], ['PATCH', '/moderation/settings'], ['GET', '/moderation/incidents'], ['DELETE', '/rooms/r/participants/p']]) {
    for (const headers of [{}, { authorization: 'Bearer wrong-passcode-here' }, { authorization: PASSCODE }]) {
      const res = await a.inject({ method, url, headers, payload: method === 'PATCH' ? { enabled: true } : undefined });
      assert.equal(res.statusCode, 401, `${method} ${url} ${JSON.stringify(headers)}`);
      assert.equal(res.headers['www-authenticate'], 'Bearer');
    }
  }
  assert.deepEqual(client.calls, []);
});

test('a missing or short passcode is a 500 that says what to do', async () => {
  for (const passcode of [undefined, 'short']) {
    const a = buildApp({ client: () => fakeClient(), passcode });
    const res = await a.inject({ url: '/moderation/settings', headers: { authorization: 'Bearer short' } });
    assert.equal(res.statusCode, 500);
    assert.match(res.json().error, /ADMIN_PASSCODE/);
  }
});

test('a missing API key secret is a 500 that says what to do', async () => {
  const a = buildApp({ client: () => { throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).'); }, passcode: PASSCODE });
  const res = await a.inject({ url: '/moderation/settings', headers: auth });
  assert.equal(res.statusCode, 500);
  assert.match(res.json().error, /PURPLEUME_API_SECRET/);
});

test('reads and changes the settings', async () => {
  const { app: a, client } = app();
  assert.equal((await a.inject({ url: '/moderation/settings', headers: auth })).statusCode, 200);
  const res = await a.inject({ method: 'PATCH', url: '/moderation/settings', headers: auth, payload: { failMode: 'closed', actions: { sexual: 'block' } } });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().failMode, 'closed');
  assert.deepEqual(client.calls[1], ['updateSettings', { failMode: 'closed', actions: { sexual: 'block' } }]);
});

test('refuses settings it does not know, without calling purpleUMe', async () => {
  const { app: a, client } = app();
  const res = await a.inject({ method: 'PATCH', url: '/moderation/settings', headers: auth, payload: { thresholds: { sexual: 0.1 } } });
  assert.equal(res.statusCode, 400);
  const notJson = await a.inject({ method: 'PATCH', url: '/moderation/settings', headers: { ...auth, 'content-type': 'application/json' }, payload: '{' });
  assert.equal(notJson.statusCode, 400);
  assert.deepEqual(client.calls, []);
});

test('lists incidents with the filters', async () => {
  const { app: a, client } = app();
  const res = await a.inject({ url: '/moderation/incidents?room=lobby&since=2026-12-01T00:00:00Z&limit=10&cursor=abc', headers: auth });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { data: [{ id: 'inc_1' }], nextCursor: 'next' });
  assert.deepEqual(client.calls[0], ['listIncidents', { room: 'lobby', since: '2026-12-01T00:00:00.000Z', limit: 10, cursor: 'abc' }]);
  assert.equal((await a.inject({ url: '/moderation/incidents?room=no%20spaces', headers: auth })).statusCode, 400);
});

test('removes, and removes with ban', async () => {
  const { app: a, client } = app();
  assert.equal((await a.inject({ method: 'DELETE', url: '/rooms/lobby/participants/alice', headers: auth })).statusCode, 204);
  assert.equal((await a.inject({ method: 'DELETE', url: '/rooms/lobby/participants/bob?ban=true', headers: auth })).statusCode, 204);
  assert.deepEqual(client.calls, [
    ['remove', 'lobby', 'alice', { ban: false, region: undefined }],
    ['remove', 'lobby', 'bob', { ban: true, region: undefined }],
  ]);
});

test("passes on purpleUMe's error", async () => {
  const { app: a } = app();
  const res = await a.inject({ method: 'DELETE', url: '/rooms/lobby/participants/gone', headers: auth });
  assert.equal(res.statusCode, 404);
  assert.equal(res.json().error, 'not_found');
});
