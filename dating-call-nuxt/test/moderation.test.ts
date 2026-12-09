import { PurpleumeClient, signWebhook } from '@purpleume/server';
import { expect, test } from 'vitest';

import { MemoryStore } from '../server/lib/memory-store';
import { receiveWebhook, reportCall } from '../server/lib/moderation';
import { API_SECRET, WEBHOOK_SECRET } from './secrets';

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

let n = 0;
function delivery(type: string, data: Record<string, unknown>, secret = WEBHOOK_SECRET) {
  const body = JSON.stringify({ id: `evt_${type}_${++n}`, type, created: Math.floor(Date.now() / 1000), data });
  return { body, headers: { 'purpleume-signature': signWebhook(body, secret, new Date()) } };
}

async function activeCall(store: MemoryStore) {
  const r = await store.start('alex', 'sam');
  if (!r.ok) throw new Error('no call');
  await store.accept(r.call.id, 'sam');
  return r.call.id;
}

test('a report removes the other person with a ban, blocks the two and ends the call', async () => {
  const store = new MemoryStore();
  const api = fakeApi();
  const id = await activeCall(store);
  expect(await reportCall(store, api.client, id, 'alex', () => {})).toBe(true);
  expect(api.requests).toEqual([{ method: 'DELETE', url: `https://api.purpleume.com/v1/rooms/${id}/participants/sam?ban=true` }]);
  expect(await store.get(id)).toMatchObject({ state: 'ended', reason: 'reported', endedBy: 'alex' });
  expect(await store.start('sam', 'alex')).toEqual({ ok: false, reason: 'blocked' });
});

test('nobody can report a call they were not in; someone who already left (not_found) is still blocked', async () => {
  const store = new MemoryStore();
  const id = await activeCall(store);
  const api = fakeApi(404, JSON.stringify({ error: { code: 'not_found', message: 'no such participant' } }));
  expect(await reportCall(store, api.client, id, 'kim', () => {})).toBe(false);
  expect(api.requests).toHaveLength(0);
  expect(await reportCall(store, api.client, id, 'sam', () => {})).toBe(true);
  expect(await store.start('alex', 'sam')).toEqual({ ok: false, reason: 'blocked' });
});

test('a signed moderation.flagged delivery removes the flagged person with a ban, closes the room and ends the call, once', async () => {
  const store = new MemoryStore();
  const api = fakeApi();
  const id = await activeCall(store);
  const { body, headers } = delivery('moderation.flagged', { room: { name: id }, participant: { identity: 'sam' }, category: 'sexual', action: 'block' });
  expect(await receiveWebhook(body, headers, WEBHOOK_SECRET, store, api.client, () => {})).toBe(204);
  expect(api.requests).toEqual([
    { method: 'DELETE', url: `https://api.purpleume.com/v1/rooms/${id}/participants/sam?ban=true` },
    { method: 'DELETE', url: `https://api.purpleume.com/v1/rooms/${id}` },
  ]);
  expect(await store.get(id)).toMatchObject({ state: 'ended', reason: 'moderation' });
  // The same delivery again: handled once.
  expect(await receiveWebhook(body, headers, WEBHOOK_SECRET, store, api.client, () => {})).toBe(204);
  expect(api.requests).toHaveLength(2);
});

test('a delivery signed with another secret, not signed, or changed after signing is refused and changes nothing', async () => {
  const store = new MemoryStore();
  const api = fakeApi();
  const id = await activeCall(store);
  const data = { room: { name: id }, participant: { identity: 'sam' }, category: 'sexual', action: 'block' };
  const wrong = delivery('moderation.flagged', data, 'whsec_someone_else');
  expect(await receiveWebhook(wrong.body, wrong.headers, WEBHOOK_SECRET, store, api.client)).toBe(400);
  expect(await receiveWebhook(wrong.body, {}, WEBHOOK_SECRET, store, api.client)).toBe(400);
  const right = delivery('moderation.flagged', data);
  expect(await receiveWebhook(right.body.replace('"sam"', '"alex"'), right.headers, WEBHOOK_SECRET, store, api.client)).toBe(400);
  expect(api.requests).toHaveLength(0);
  expect((await store.get(id))?.state).toBe('active');
});

test('without the signing secret nothing is accepted', async () => {
  const api = fakeApi();
  const { body, headers } = delivery('moderation.flagged', { room: { name: 'call-x' }, participant: { identity: 'sam' } });
  expect(await receiveWebhook(body, headers, '', new MemoryStore(), api.client)).toBe(500);
  expect(api.requests).toHaveLength(0);
});

test('a failure lets the next delivery of the same event through', async () => {
  const store = new MemoryStore();
  const id = await activeCall(store);
  const broken = fakeApi(500, JSON.stringify({ error: { code: 'internal', message: 'boom' } }));
  const { body, headers } = delivery('moderation.flagged', { room: { name: id }, participant: { identity: 'sam' } });
  await expect(receiveWebhook(body, headers, WEBHOOK_SECRET, store, broken.client, () => {})).rejects.toThrow();
  // The call ends all the same, and the event id is forgotten for the retry.
  expect((await store.get(id))?.state).toBe('ended');
  expect(await store.once(JSON.parse(body).id, 60)).toBe(true);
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
