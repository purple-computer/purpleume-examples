import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeToken } from '@purpleume/server';

// A made-up secret in the right format: tokens are signed locally.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;

import { readEvent } from '../lib/event';
import { hostToken, ticketId, ticketToken, whipToken } from '../lib/server';
import { newTicket } from '../lib/store';
import type { Ticket, TicketStatus } from '../lib/store';

const T = Date.UTC(2030, 0, 31, 19, 0);
const show = readEvent({ TICKET_PRICE: '1500', EVENT_ROOM: 'show-1', EVENT_STARTS_AT: new Date(T).toISOString(), EVENT_HOURS: '2' });

function ticket(status: TicketStatus): Ticket {
  return { ...newTicket(T), status };
}

test('only a paid ticket gets a token', () => {
  assert.deepEqual(ticketToken(ticket('pending'), show, T), { status: 402, error: 'the payment is not confirmed yet' });
  assert.equal((ticketToken(ticket('refunded'), show, T) as { status: number }).status, 403);
  assert.equal((ticketToken(ticket('expired'), show, T) as { status: number }).status, 403);
});

test('a paid ticket gets a token only while the doors are open', () => {
  const t = ticket('paid');
  assert.deepEqual(ticketToken(t, show, T - 31 * 60_000), { status: 403, error: 'the doors are not open yet', opensAt: T - 30 * 60_000 });
  assert.deepEqual(ticketToken(t, show, T + 2 * 3600_000), { status: 410, error: 'the show is over' });
  assert.ok('token' in ticketToken(t, show, T - 30 * 60_000));
});

test('the viewer token is view-only, for the show room, with the ticket identity', () => {
  const t = ticket('paid');
  const result = ticketToken(t, show, T);
  assert.ok('token' in result);
  const { claims } = decodeToken(result.token);
  assert.equal(claims.room, 'show-1');
  assert.equal(claims.sub, t.identity);
  assert.notEqual(claims.sub, t.id);
  assert.deepEqual(claims.grants, { publish: false, subscribe: true, sources: [], message: false });
  assert.equal(claims.exp - claims.iat, 600);
});

test('near the end, the token lasts until the end and at least a minute', () => {
  const t = ticket('paid');
  const end = T + 2 * 3600_000;
  const late = ticketToken(t, show, end - 120_000) as { token: string };
  const { claims } = decodeToken(late.token);
  assert.equal(claims.exp - claims.iat, 120);
  const last = ticketToken(t, show, end - 10_000) as { token: string };
  assert.equal(decodeToken(last.token).claims.exp - decodeToken(last.token).claims.iat, 60);
});

test('the performer publishes camera and microphone, moderated; OBS cannot subscribe', () => {
  const host = decodeToken(hostToken(show)).claims;
  assert.equal(host.sub, 'host');
  assert.deepEqual(host.grants, { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false });
  assert.equal(host.moderation, true);
  const obs = decodeToken(whipToken(show)).claims;
  assert.equal(obs.sub, 'studio');
  assert.equal(obs.grants?.subscribe, false);
  assert.equal(obs.room, 'show-1');
});

test('a ticket id from a URL must be a UUID', () => {
  assert.equal(ticketId('3b241101-e2bb-4255-8caf-4136c566a962'), '3b241101-e2bb-4255-8caf-4136c566a962');
  assert.equal(ticketId('../x'), null);
  assert.equal(ticketId('3B241101-E2BB-4255-8CAF-4136C566A962'), null);
});
