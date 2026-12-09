import { PurpleumeClient, signWebhook } from '@purpleume/server';
import { expect, test } from 'vitest';

import { MemoryStore } from '../src/lib/server/memory-store.ts';
import { receiveWebhook, removeAndBan } from '../src/lib/server/moderation.ts';
import { API_SECRET, WEBHOOK_SECRET } from './secrets.ts';

/** purpleUMe's REST API, faked: records the requests and answers with `status`. */
function fakeApi(status = 204, body = '') {
  const requests: { method: string; url: string }[] = [];
  const client = new PurpleumeClient({
    apiSecret: API_SECRET,
    maxRetries: 0,
    fetch: async (input, init) => {
      requests.push({ method: init?.method ?? 'GET', url: String(input) });
      return new Response(status === 204 ? null : body, { status, headers: { 'content-type': 'application/json' } });
    },
  });
  return { client, requests };
}

function delivery(type: string, data: Record<string, unknown>, secret = WEBHOOK_SECRET) {
  const body = JSON.stringify({ id: `evt_${type}`, type, created: Math.floor(Date.now() / 1000), data });
  return { body, headers: { 'purpleume-signature': signWebhook(body, secret, new Date()) } };
}

const flagged = { room: { name: 'random-1' }, participant: { identity: 'v-flagged' }, category: 'sexual', action: 'block' };

test('a report or a flag removes the person with a ban, and keeps them and their IP address out of matching', async () => {
  const store = new MemoryStore();
  const api = fakeApi();
  await removeAndBan(store, api.client, 'random-1', 'v-bad', '203.0.113.7');
  expect(api.requests).toEqual([{ method: 'DELETE', url: 'https://api.purpleume.com/v1/rooms/random-1/participants/v-bad?ban=true' }]);
  expect(await store.match('v-bad', '')).toEqual({ status: 'banned' });
  expect(await store.match('v-new-cookie', '203.0.113.7')).toEqual({ status: 'banned' });
});

test('someone who had already left (not_found) is still banned', async () => {
  const store = new MemoryStore();
  const api = fakeApi(404, JSON.stringify({ error: { code: 'not_found', message: 'no such participant' } }));
  await removeAndBan(store, api.client, 'random-1', 'v-gone', '');
  expect(await store.match('v-gone', '')).toEqual({ status: 'banned' });
});

test('a signed moderation.flagged delivery removes and bans the flagged person', async () => {
  const store = new MemoryStore();
  const api = fakeApi();
  const { body, headers } = delivery('moderation.flagged', flagged);
  expect(await receiveWebhook(body, headers, WEBHOOK_SECRET, store, api.client, () => {})).toBe(204);
  expect(api.requests).toHaveLength(1);
  expect(await store.match('v-flagged', '')).toEqual({ status: 'banned' });
});

test('a delivery signed with another secret, or not signed, is refused and changes nothing', async () => {
  const store = new MemoryStore();
  const api = fakeApi();
  const wrong = delivery('moderation.flagged', flagged, 'whsec_someone_else');
  expect(await receiveWebhook(wrong.body, wrong.headers, WEBHOOK_SECRET, store, api.client)).toBe(400);
  expect(await receiveWebhook(wrong.body, {}, WEBHOOK_SECRET, store, api.client)).toBe(400);
  // The body changed after signing.
  const right = delivery('moderation.flagged', flagged);
  expect(await receiveWebhook(right.body.replace('v-flagged', 'v-someone'), right.headers, WEBHOOK_SECRET, store, api.client)).toBe(400);
  expect(api.requests).toHaveLength(0);
  expect(await store.match('v-flagged', '')).toEqual({ status: 'waiting' });
});

test('without the signing secret nothing is accepted', async () => {
  const api = fakeApi();
  const { body, headers } = delivery('moderation.flagged', flagged);
  expect(await receiveWebhook(body, headers, '', new MemoryStore(), api.client)).toBe(500);
  expect(api.requests).toHaveLength(0);
});

test('paused and resumed go to the log; other events are accepted and ignored', async () => {
  const api = fakeApi();
  const lines: string[] = [];
  for (const type of ['moderation.paused', 'moderation.resumed', 'participant.joined', 'something.new']) {
    const { body, headers } = delivery(type, { reason: 'free_plan_limit' });
    expect(await receiveWebhook(body, headers, WEBHOOK_SECRET, new MemoryStore(), api.client, (l) => lines.push(l))).toBe(204);
  }
  expect(lines.map((l) => JSON.parse(l).event)).toEqual(['moderation.paused', 'moderation.resumed']);
  expect(api.requests).toHaveLength(0);
});
