import { expect, test } from 'vitest';

import { signWebhook } from '@purpleume/server';

import { presence, receive } from '../server/lib/webhooks';

const SECRET = `whsec_${'k'.repeat(32)}`;

/** A delivery signed like purpleUMe signs it. */
function delivery(event: object, secret = SECRET) {
  const raw = JSON.stringify(event);
  return { raw, headers: { 'purpleume-signature': signWebhook(raw, secret, Math.floor(Date.now() / 1000)), 'content-type': 'application/json' } };
}

const room = { name: 'nuxt-lobby', sid: 'rm_1' };
const participant = { sid: 'pa_1', identity: 'guest-1', name: 'Ana' };
const base = { created: Math.floor(Date.now() / 1000), region: 'global', project: 'prj_1', apiVersion: '2026-11-01' };

test('a signed participant.joined and participant.left update presence, once per event id', () => {
  const lines: string[] = [];
  const joined = delivery({ ...base, id: 'evt_join_1', type: 'participant.joined', data: { room, participant } });
  expect(receive(joined.raw, joined.headers, SECRET, (l) => lines.push(l))).toBe(204);
  expect([...presence.get('nuxt-lobby')!]).toEqual(['guest-1']);
  // The same delivery again (a retry): answered 204, handled once.
  expect(receive(joined.raw, joined.headers, SECRET, (l) => lines.push(l))).toBe(204);
  expect(lines).toEqual(['Ana joined nuxt-lobby']);

  const left = delivery({ ...base, id: 'evt_left_1', type: 'participant.left', data: { room, participant, reason: 'left', durationSeconds: 42 } });
  expect(receive(left.raw, left.headers, SECRET, (l) => lines.push(l))).toBe(204);
  expect(presence.has('nuxt-lobby')).toBe(false);
  expect(lines.at(-1)).toBe('Ana left nuxt-lobby (left, 42 s)');
});

test('a wrong signature, a changed body or a missing header is refused with 400', () => {
  const ok = delivery({ ...base, id: 'evt_2', type: 'participant.joined', data: { room, participant } });
  const wrong = delivery({ ...base, id: 'evt_3', type: 'participant.joined', data: { room, participant } }, `whsec_${'x'.repeat(32)}`);
  expect(receive(wrong.raw, wrong.headers, SECRET)).toBe(400);
  expect(receive(ok.raw.replace('Ana', 'Eve'), ok.headers, SECRET)).toBe(400);
  expect(receive(ok.raw, {}, SECRET)).toBe(400);
});

test('without the webhook secret it answers 500', () => {
  const ok = delivery({ ...base, id: 'evt_4', type: 'webhook.test', data: {} });
  const errors: unknown[] = [];
  const saved = console.error;
  console.error = (...a: unknown[]) => errors.push(a);
  try {
    expect(receive(ok.raw, ok.headers, '')).toBe(500);
  } finally {
    console.error = saved;
  }
  expect(String(errors[0])).toMatch(/PURPLEUME_WEBHOOK_SECRET/);
});
