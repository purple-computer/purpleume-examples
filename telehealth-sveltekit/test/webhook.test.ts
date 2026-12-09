import { signWebhook } from '@purpleume/server';
import { expect, test } from 'vitest';

import { newVisitId, roomOf } from '../src/lib/server/session.ts';
import { MemoryStore } from '../src/lib/server/store.ts';
import { handleWebhook } from '../src/lib/server/webhook.ts';
import { API_SECRET, WEBHOOK_SECRET } from './secrets.ts';

function delivery(id: string, type: string, room: string, created: number, secret = WEBHOOK_SECRET) {
  const body = JSON.stringify({ id, type, created, data: { room: { name: room } } });
  return { body, headers: { 'purpleume-signature': signWebhook(body, secret, new Date()) } };
}

test('room.started and room.finished set the visit times, once per event id', async () => {
  const store = new MemoryStore();
  const id = newVisitId(API_SECRET);
  await store.create(id, Date.now());
  const room = roomOf(API_SECRET, id)!;

  const started = delivery('evt_1', 'room.started', room, 1_700_000_000);
  expect(await handleWebhook(started.body, started.headers, WEBHOOK_SECRET, API_SECRET, store)).toEqual({ status: 204, note: 'room.started' });
  expect(await handleWebhook(started.body, started.headers, WEBHOOK_SECRET, API_SECRET, store)).toEqual({ status: 204, note: 'duplicate' });
  const finished = delivery('evt_2', 'room.finished', room, 1_700_000_600);
  await handleWebhook(finished.body, finished.headers, WEBHOOK_SECRET, API_SECRET, store);
  expect(await store.get(id)).toMatchObject({ roomStartedAt: 1_700_000_000_000, roomFinishedAt: 1_700_000_600_000 });

  const other = delivery('evt_3', 'room.started', 'someone-elses-room', 1_700_000_000);
  expect((await handleWebhook(other.body, other.headers, WEBHOOK_SECRET, API_SECRET, store)).note).toBe('ignored');
});

test('a wrong signature, a changed body or a missing secret is refused', async () => {
  const store = new MemoryStore();
  const d = delivery('evt_1', 'room.started', 'visit-abcdefghjk', 1_700_000_000, 'whsec_other');
  expect((await handleWebhook(d.body, d.headers, WEBHOOK_SECRET, API_SECRET, store)).status).toBe(400);
  const ok = delivery('evt_2', 'room.started', 'visit-abcdefghjk', 1_700_000_000);
  expect((await handleWebhook(ok.body.replace('evt_2', 'evt_9'), ok.headers, WEBHOOK_SECRET, API_SECRET, store)).status).toBe(400);
  expect((await handleWebhook(ok.body, {}, WEBHOOK_SECRET, API_SECRET, store)).status).toBe(400);
  expect((await handleWebhook(ok.body, ok.headers, '', API_SECRET, store)).status).toBe(500);
});
