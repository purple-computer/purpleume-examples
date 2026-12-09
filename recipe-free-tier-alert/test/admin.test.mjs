import { test } from 'node:test';
import assert from 'node:assert/strict';

import { signWebhook } from '@purpleume/server';

process.env.PURPLEUME_WEBHOOK_SECRET = 'whsec_test_admin_0123456789';
process.env.ADMIN_PASSCODE = 'correct horse battery';
delete process.env.PURPLEUME_API_SECRET;
delete process.env.ALERT_WEBHOOK_URL;
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.KV_REST_API_URL;

const { POST: webhook } = await import('../api/webhook.js');
const alert = await import('../api/alert.js');

let n = 0;
const admin = (method, passcode = 'correct horse battery') =>
  new Request('http://localhost/api/alert', { method, headers: { 'x-forwarded-for': `198.51.100.${++n}`, ...(passcode ? { authorization: `Bearer ${passcode}` } : {}) } });

test('the admin page needs the passcode', async () => {
  assert.equal((await alert.GET(admin('GET', null))).status, 401);
  assert.equal((await alert.GET(admin('GET', 'wrong passcode!!'))).status, 401);
  assert.equal((await alert.POST(admin('POST', 'wrong passcode!!'))).status, 401);
});

test('a delivered threshold shows on the admin page until acknowledged (no API key, no chat)', async () => {
  const event = {
    id: 'evt_admin', type: 'usage.free_tier_threshold', created: Math.floor(Date.now() / 1000), region: null, project: 'prj_test', apiVersion: '2026-11-01',
    data: { meter: 'free_allowance', percent: 80, used: 80_000_000, included: 100_000_000, usedUsd: '80.00', allowanceUsd: '100.00', periodStart: '2026-11-29T00:00:00Z', periodEnd: '2026-12-29T00:00:00Z' },
  };
  const raw = JSON.stringify(event);
  const res = await webhook(new Request('http://localhost/api/webhook', {
    method: 'POST', headers: { 'Purpleume-Signature': signWebhook(raw, process.env.PURPLEUME_WEBHOOK_SECRET) }, body: raw,
  }));
  assert.equal(res.status, 200);
  const open = (await (await alert.GET(admin('GET'))).json()).alert;
  assert.equal(open.eventId, 'evt_admin');
  assert.match(open.text, /80% of the free allowance/);
  assert.equal((await alert.POST(admin('POST'))).status, 200);
  assert.equal((await (await alert.GET(admin('GET'))).json()).alert, null);
});

test('without the settings it answers 500 and says what to set', async () => {
  const saved = process.env.ADMIN_PASSCODE;
  delete process.env.ADMIN_PASSCODE;
  try {
    const res = await alert.GET(admin('GET'));
    assert.equal(res.status, 500);
    assert.match((await res.json()).error, /ADMIN_PASSCODE/);
  } finally {
    process.env.ADMIN_PASSCODE = saved;
  }
  delete process.env.PURPLEUME_WEBHOOK_SECRET;
  const res = await webhook(new Request('http://localhost/api/webhook', { method: 'POST', body: '{}' }));
  assert.equal(res.status, 500);
  assert.match((await res.json()).error, /PURPLEUME_WEBHOOK_SECRET/);
});
