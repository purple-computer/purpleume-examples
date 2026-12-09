import { test } from 'node:test';
import assert from 'node:assert/strict';

import { PurpleumeClient, signWebhook } from '@purpleume/server';

import { createWebhookHandler } from '../api/webhook.js';
import { catchUp, DEFAULTS, RETENTION_SECONDS, startFrom } from '../lib/catch-up.js';
import { MemoryStore } from '../lib/store.js';

const SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
const WHSEC = 'whsec_test_0123456789abcdef';
const NOW = Date.parse('2026-12-09T12:00:00Z');
const T = NOW / 1000;

const ev = (id, created, type = 'participant.joined') => ({
  id, type, created, region: 'global', project: 'prj_test', apiVersion: '2026-11-01',
  data: { room: { name: 'standup', sid: 'rm_1' }, participant: { sid: 'pa_1', identity: 'user-42' } },
});

/** A fake GET /v1/events that pages two events at a time, oldest first. */
function fakeApi(events) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    assert.equal(new Headers(init.headers).get('authorization'), `Bearer ${SECRET}`);
    assert.equal(u.pathname, '/v1/events');
    const since = Date.parse(u.searchParams.get('since')) / 1000;
    const offset = Number(u.searchParams.get('cursor') ?? 0);
    calls.push({ since: u.searchParams.get('since'), cursor: u.searchParams.get('cursor'), limit: u.searchParams.get('limit') });
    const all = events.filter((e) => e.created >= since).sort((a, b) => a.created - b.created);
    const data = all.slice(offset, offset + 2);
    return Response.json({ data, nextCursor: offset + 2 < all.length ? String(offset + 2) : null });
  };
  return { client: new PurpleumeClient({ apiSecret: SECRET, fetch, maxRetries: 0 }), calls };
}
function recorder() {
  const seen = [];
  const handle = async (e, source) => { seen.push(`${e.id}:${source}`); };
  return { seen, handle };
}

test('the first run reads the last 24 hours, following nextCursor to the end', async () => {
  const events = [ev('evt_old', T - 2 * 86400), ev('evt_1', T - 3000), ev('evt_2', T - 2000), ev('evt_3', T - 1000)];
  const { client, calls } = fakeApi(events);
  const store = new MemoryStore();
  const { seen, handle } = recorder();
  const r = await catchUp({ client, store, handle, now: NOW });
  assert.equal(r.since, new Date((T - 86400) * 1000).toISOString());
  assert.deepEqual(seen, ['evt_1:catch-up', 'evt_2:catch-up', 'evt_3:catch-up']);
  assert.equal(r.pages, 2);
  assert.equal(r.handled, 3);
  assert.deepEqual(calls.map((c) => [c.cursor, c.limit]), [[null, '200'], ['2', '200']]);
  assert.equal(await store.caughtUp(), T - 1000);
});

test('the next run starts the look-back before caughtUp and handles nothing twice', async () => {
  const events = [ev('evt_1', T - 3000), ev('evt_2', T - 1000)];
  const { client, calls } = fakeApi(events);
  const store = new MemoryStore();
  const { seen, handle } = recorder();
  await catchUp({ client, store, handle, now: NOW });
  // An event stored late, with a created time inside the look-back.
  events.push(ev('evt_late', T - 900), ev('evt_new', T + 60));
  const r = await catchUp({ client, store, handle, now: NOW + 120_000 });
  assert.equal(calls.at(-1).since, new Date((T - 1000 - DEFAULTS.lookbackSeconds) * 1000).toISOString());
  assert.deepEqual(seen, ['evt_1:catch-up', 'evt_2:catch-up', 'evt_late:catch-up', 'evt_new:catch-up']);
  assert.equal(r.listed, 3);
  assert.equal(r.handled, 2);
});

test('an event that came by webhook is skipped by the catch-up, and one missed before it is read', async () => {
  const events = [ev('evt_missed', T - 2000), ev('evt_webhook', T - 1000)];
  const { client } = fakeApi(events);
  const store = new MemoryStore();
  const { seen, handle } = recorder();
  const webhook = createWebhookHandler({ secret: () => WHSEC, store: () => store, handle });
  const raw = JSON.stringify(events[1]);
  const res = await webhook(new Request('http://localhost/api/webhook', { method: 'POST', headers: { 'Purpleume-Signature': signWebhook(raw, WHSEC) }, body: raw }));
  assert.equal((await res.json()).status, 'handled');
  assert.equal(await store.caughtUp(), 0, 'a webhook does not move the position');
  await catchUp({ client, store, handle, now: NOW });
  assert.deepEqual(seen, ['evt_webhook:webhook', 'evt_missed:catch-up']);
});

test('a handler that fails stops the run; the next run tries the event again', async () => {
  const events = [ev('evt_a', T - 3000), ev('evt_b', T - 2000), ev('evt_c', T - 1000)];
  const { client } = fakeApi(events);
  const store = new MemoryStore();
  const seen = [];
  let fail = true;
  const handle = async (e) => { if (fail && e.id === 'evt_b') throw new Error('database down'); seen.push(e.id); };
  await assert.rejects(catchUp({ client, store, handle, now: NOW }), /database down/);
  assert.equal(await store.caughtUp(), 0, 'the page with the failure did not move the position');
  fail = false;
  const r = await catchUp({ client, store, handle, now: NOW });
  assert.deepEqual(seen, ['evt_a', 'evt_b', 'evt_c']);
  assert.equal(r.handled, 2);
});

test('two runs at the same time: the second one is skipped', async () => {
  const store = new MemoryStore();
  const token = await store.lock();
  const r = await catchUp({ client: fakeApi([]).client, store, handle: async () => {}, now: NOW });
  assert.deepEqual(r, { skipped: 'another run is in progress' });
  await store.unlock(token);
  assert.equal((await catchUp({ client: fakeApi([]).client, store, handle: async () => {}, now: NOW })).listed, 0);
});

test('a position older than 30 days starts at the oldest kept event', async () => {
  const store = new MemoryStore();
  await store.setCaughtUp(T - 60 * 86400);
  assert.equal((await startFrom(store, NOW)).getTime() / 1000, T - RETENTION_SECONDS + 60);
});

test('the webhook route checks the signature on the raw body and handles each id once', async () => {
  const store = new MemoryStore();
  const { seen, handle } = recorder();
  const webhook = createWebhookHandler({ secret: () => WHSEC, store: () => store, handle });
  const e = ev('evt_w', T);
  const raw = JSON.stringify(e);
  const post = (body, secret = WHSEC, sigBody = body) =>
    webhook(new Request('http://localhost/api/webhook', { method: 'POST', headers: { 'Purpleume-Signature': signWebhook(sigBody, secret) }, body }));
  assert.equal((await post(raw, 'whsec_wrong')).status, 400);
  assert.equal((await post(JSON.stringify(e, null, 2), WHSEC, raw)).status, 400);
  assert.equal((await (await post(raw)).json()).status, 'handled');
  assert.equal((await (await post(raw)).json()).status, 'duplicate');
  assert.deepEqual(seen, ['evt_w:webhook']);
});
