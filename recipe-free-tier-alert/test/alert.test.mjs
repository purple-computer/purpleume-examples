import { test } from 'node:test';
import assert from 'node:assert/strict';

import { signWebhook } from '@purpleume/server';

import { createWebhookHandler } from '../api/webhook.js';
import { MemoryStore } from '../lib/store.js';
import { describe, handleEvent } from '../lib/threshold.js';

const SECRET = 'whsec_test_0123456789abcdef';

// A delivery as purpleUMe sends it: usage.free_tier_threshold is project-wide,
// so region is null. used and included are micro-dollars for this meter.
const threshold = (id, percent = 80, meter = 'free_allowance') => ({
  id, type: 'usage.free_tier_threshold', created: Math.floor(Date.now() / 1000), region: null, project: 'prj_test', apiVersion: '2026-11-01',
  data: {
    meter, percent,
    used: percent * 1_000_000, included: 100_000_000,
    usedUsd: `${percent}.00`, allowanceUsd: '100.00',
    periodStart: '2026-11-29T00:00:00Z', periodEnd: '2026-12-29T00:00:00Z',
  },
});
function delivery(event, { secret = SECRET, at = new Date(), body } = {}) {
  const raw = body ?? JSON.stringify(event);
  return new Request('http://localhost/api/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Purpleume-Signature': signWebhook(raw, secret, at), 'Purpleume-Event-Id': event.id },
    body: raw,
  });
}
function setup({ chat = async () => true, freeTier = async () => ({ usedUsd: '81.20', allowanceUsd: '100.00', plan: 'free' }) } = {}) {
  const store = new MemoryStore();
  const sent = [];
  const handler = createWebhookHandler({
    secret: () => SECRET,
    store: () => store,
    handle: (event, deps) => handleEvent(event, { ...deps, freeTier, chat: async (text) => { sent.push(text); return chat(text); } }),
  });
  return { handler, store, sent };
}

test('a threshold event becomes one chat message and an open alert', async () => {
  const { handler, store, sent } = setup();
  const res = await handler(delivery(threshold('evt_80')));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).status, 'alerted');
  assert.equal(sent.length, 1);
  assert.match(sent[0], /80% of the free allowance used \(\$80\.00 of \$100\.00\)/);
  assert.match(sent[0], /ends 2026-12-29/);
  assert.match(sent[0], /Now: \$81\.20 of \$100\.00 on the free plan/);
  const open = await store.getAlert();
  assert.equal(open.eventId, 'evt_80');
  assert.equal(open.percent, 80);
});

test('a repeated delivery sends nothing a second time', async () => {
  const { handler, sent } = setup();
  const e = threshold('evt_twice');
  await handler(delivery(e));
  const again = await handler(delivery(e));
  assert.equal(again.status, 200);
  assert.equal((await again.json()).status, 'duplicate');
  assert.equal(sent.length, 1);
});

test('100 percent replaces the 80 percent alert and says what stops', async () => {
  const { handler, store } = setup();
  await handler(delivery(threshold('evt_a', 80)));
  await handler(delivery(threshold('evt_b', 100)));
  const open = await store.getAlert();
  assert.equal(open.eventId, 'evt_b');
  assert.match(open.text, /new joins are refused/);
});

test('the spending limit of a paid plan, and meters counted in minutes', () => {
  const limit = describe({ ...threshold('x', 100, 'spending_limit').data, allowanceUsd: '500.00', usedUsd: '500.00' });
  assert.match(limit.text, /100% of the monthly spending limit used \(\$500\.00 of \$500\.00\)/);
  assert.match(limit.text, /limit is raised/);
  const minutes = describe({ meter: 'participant_minutes', percent: 80, used: 8000, included: 10000, periodEnd: '2026-12-29T00:00:00Z' });
  assert.match(minutes.text, /80% of participant_minutes used \(8000 of 10000\)/);
});

test('a failing chat releases the id, so purpleUMe retries and the retry sends it', async () => {
  let fail = true;
  const { handler, sent } = setup({ chat: async () => { if (fail) throw new Error('chat down'); return true; } });
  const e = threshold('evt_retry');
  assert.equal((await handler(delivery(e))).status, 500);
  fail = false;
  assert.equal((await (await handler(delivery(e))).json()).status, 'alerted');
  assert.equal(sent.length, 2);
});

test('the alert goes out without the current numbers when GET /v1/usage fails', async () => {
  const { handler, sent } = setup({ freeTier: async () => { throw Object.assign(new Error('x'), { code: 'unavailable' }); } });
  assert.equal((await handler(delivery(threshold('evt_nousage')))).status, 200);
  assert.equal(sent.length, 1);
  assert.doesNotMatch(sent[0], /Now:/);
});

test('other event types are accepted and ignored', async () => {
  const { handler, sent } = setup();
  const e = { ...threshold('evt_other'), type: 'room.started', region: 'global', data: { room: { name: 'r', sid: 'rm_1' } } };
  const res = await handler(delivery(e));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).status, 'ignored');
  assert.equal(sent.length, 0);
});

test('the signature is checked on the raw body before anything runs', async () => {
  const { handler, sent, store } = setup();
  const e = threshold('evt_sig');
  assert.equal((await handler(delivery(e, { secret: 'whsec_wrong' }))).status, 400);
  const signed = delivery(e);
  const reformatted = new Request(signed.url, { method: 'POST', headers: signed.headers, body: JSON.stringify(e, null, 2) });
  assert.equal((await handler(reformatted)).status, 400);
  assert.equal((await handler(delivery(e, { at: new Date(Date.now() - 10 * 60_000) }))).status, 400);
  assert.equal((await handler(new Request('http://localhost/api/webhook', { method: 'POST', body: JSON.stringify(e) }))).status, 400);
  assert.equal(sent.length, 0);
  assert.equal(await store.getAlert(), null);
});
