import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { signWebhook } from '@purpleume/server';

import { call } from './helpers';
import webhook, { config } from '../pages/api/webhooks/purpleume';
import { clearHistory, history } from '../lib/history';

const SECRET = 'whsec_' + 'test'.repeat(8);
process.env.PURPLEUME_WEBHOOK_SECRET = SECRET;
let n = 0;

function delivery(type: string, data: object, secret = SECRET) {
  const now = Math.floor(Date.now() / 1000);
  const event = { id: `evt_${String(++n).padStart(26, '0')}`, type, created: now, region: 'global', project: 'prj_01JCM4T8Z2Q0V7N3K5R9XB6DYE', apiVersion: '2026-11-15', data };
  // Spaces in the JSON: re-encoding a parsed body would lose them and break the signature.
  const raw = JSON.stringify(event, null, 2);
  return { raw, headers: { 'purpleume-signature': signWebhook(raw, secret, now), 'purpleume-event-id': event.id } };
}

beforeEach(clearHistory);

test('the route turns the body parser off', () => {
  assert.deepEqual(config, { api: { bodyParser: false } });
});

test('room.started and room.finished make one row; a repeat is skipped', async () => {
  const room = { name: 'lobby', sid: 'rm_1' };
  const started = delivery('room.started', { room });
  assert.equal((await call(webhook, started)).status, 204);
  assert.equal((await call(webhook, started)).status, 204); // the same delivery again
  const finished = delivery('room.finished', { room, usage: { durationSeconds: 300, peakParticipants: 2 } });
  assert.equal((await call(webhook, finished)).status, 204);
  const rows = history();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].room, 'lobby');
  assert.ok(rows[0].startedAt && rows[0].finishedAt);
  assert.equal(rows[0].durationSeconds, 300);
  assert.equal(rows[0].peakParticipants, 2);
});

test('a wrong signature or an edited body is refused', async () => {
  const bad = delivery('room.started', { room: { name: 'lobby', sid: 'rm_2' } }, 'whsec_' + 'nope'.repeat(8));
  assert.equal((await call(webhook, bad)).status, 400);
  const good = delivery('room.started', { room: { name: 'lobby', sid: 'rm_3' } });
  assert.equal((await call(webhook, { ...good, raw: good.raw.replace('lobby', 'other') })).status, 400);
  assert.equal((await call(webhook, { raw: '{}', headers: {} })).status, 400);
  assert.deepEqual(history(), []);
});

test('other event types are accepted and not recorded', async () => {
  const joined = delivery('participant.joined', { room: { name: 'lobby', sid: 'rm_4' }, participant: { sid: 'pa_1', identity: 'user-1' } });
  assert.equal((await call(webhook, joined)).status, 204);
  assert.deepEqual(history(), []);
});

test('only POST, and 500 without the webhook secret', async () => {
  assert.equal((await call(webhook, { method: 'GET' })).status, 405);
  delete process.env.PURPLEUME_WEBHOOK_SECRET;
  try {
    assert.equal((await call(webhook, delivery('room.started', { room: { name: 'x', sid: 'rm_5' } }))).status, 500);
  } finally {
    process.env.PURPLEUME_WEBHOOK_SECRET = SECRET;
  }
});
