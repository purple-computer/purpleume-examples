import { test } from 'node:test';
import assert from 'node:assert/strict';

import { signWebhook } from '@purpleume/server';

import { createWebhookHandler } from '../api/webhook.js';
import { MemoryProcessed, PROCESSING_SECONDS } from '../lib/processed.js';

const SECRET = 'whsec_test_0123456789abcdef';

function delivery(event, { secret = SECRET, at = new Date(), body } = {}) {
  const raw = body ?? JSON.stringify(event);
  return new Request('http://localhost/api/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Purpleume-Signature': signWebhook(raw, secret, at), 'Purpleume-Event-Id': event.id },
    body: raw,
  });
}
const event = (id, type = 'participant.joined') => ({
  id, type, created: Math.floor(Date.now() / 1000), region: 'global', project: 'prj_test', apiVersion: '2026-11-01',
  data: { room: { name: 'standup', sid: 'rm_1' }, participant: { sid: 'pa_1', identity: 'user-42' } },
});
function setup(handle = async () => {}) {
  const store = new MemoryProcessed();
  const seen = [];
  const handler = createWebhookHandler({ secret: () => SECRET, store: () => store, handle: async (e) => { seen.push(e.id); await handle(e); } });
  return { handler, seen, store };
}

test('the same event delivered twice is handled once; both get 200', async () => {
  const { handler, seen } = setup();
  const e = event('evt_once');
  const first = await handler(delivery(e));
  const second = await handler(delivery(e));
  assert.equal(first.status, 200);
  assert.equal((await first.json()).status, 'handled');
  assert.equal(second.status, 200);
  assert.equal((await second.json()).status, 'duplicate');
  assert.deepEqual(seen, ['evt_once']);
});

test('two copies at the same moment: only one runs the handler', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const { handler, seen } = setup(() => gate);
  const e = event('evt_race');
  const a = handler(delivery(e));
  const b = await handler(delivery(e));
  assert.equal((await b.json()).status, 'in_progress');
  release();
  assert.equal((await (await a).json()).status, 'handled');
  assert.deepEqual(seen, ['evt_race']);
});

test('a failed handler releases the id, so the retry handles it', async () => {
  let fail = true;
  const { handler, seen } = setup(async () => { if (fail) throw new Error('database down'); });
  const e = event('evt_retry');
  assert.equal((await handler(delivery(e))).status, 500);
  fail = false;
  const retry = await handler(delivery(e));
  assert.equal(retry.status, 200);
  assert.equal((await retry.json()).status, 'handled');
  assert.deepEqual(seen, ['evt_retry', 'evt_retry']);
});

test('the signature is checked on the raw body before anything else', async () => {
  const { handler, seen } = setup();
  const e = event('evt_sig');
  assert.equal((await handler(delivery(e, { secret: 'whsec_wrong' }))).status, 400);
  // The same JSON with other whitespace is other bytes: refused.
  const signed = delivery(e);
  const reformatted = new Request(signed.url, { method: 'POST', headers: signed.headers, body: JSON.stringify(e, null, 2) });
  assert.equal((await handler(reformatted)).status, 400);
  // Older than 5 minutes.
  assert.equal((await handler(delivery(e, { at: new Date(Date.now() - 10 * 60_000) }))).status, 400);
  const unsigned = new Request('http://localhost/api/webhook', { method: 'POST', body: JSON.stringify(e) });
  assert.equal((await handler(unsigned)).status, 400);
  assert.deepEqual(seen, [], 'nothing was handled');
});

test('unknown event types are accepted', async () => {
  const { handler, seen } = setup();
  const res = await handler(delivery(event('evt_new', 'something.new')));
  assert.equal(res.status, 200);
  assert.deepEqual(seen, ['evt_new']);
});

test('a claim left behind by a crash runs out', async () => {
  const store = new MemoryProcessed();
  const t = 1_000_000;
  assert.equal(await store.claim('evt_crash', t), 'claimed');
  assert.equal(await store.claim('evt_crash', t + 1000), 'processing');
  assert.equal(await store.claim('evt_crash', t + PROCESSING_SECONDS * 1000 + 1), 'claimed');
  await store.done('evt_crash', t);
  assert.equal(await store.claim('evt_crash', t + 1000), 'done');
});

test('without the secret it answers 500 and says what to set', async () => {
  delete process.env.PURPLEUME_WEBHOOK_SECRET;
  const { POST } = await import('../api/webhook.js');
  const res = await POST(delivery(event('evt_y')));
  assert.equal(res.status, 500);
  assert.match((await res.json()).error, /PURPLEUME_WEBHOOK_SECRET/);
});
