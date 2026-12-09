import assert from 'node:assert/strict';
import { test } from 'vitest';

import { canJoin, statusText, tokenError } from '../src/lib/booking.ts';
import { JOIN_EARLY_MS } from '../src/lib/server/rules.ts';
import type { BookingView } from '../src/lib/server/views.ts';

const start = Date.UTC(2030, 0, 1, 9, 0);
const view = (status: BookingView['status']): BookingView => ({
  id: 'b1',
  status,
  start,
  end: start + 30 * 60_000,
  joinFrom: start - JOIN_EARLY_MS,
  clientName: 'Ana',
  checkoutUrl: null,
  now: start,
});

test('the Join button opens five minutes before the start and closes a minute before the end', () => {
  assert.equal(canJoin(view('paid'), start - JOIN_EARLY_MS - 1), false);
  assert.equal(canJoin(view('paid'), start - JOIN_EARLY_MS), true);
  assert.equal(canJoin(view('paid'), start + 29 * 60_000 - 1), true);
  assert.equal(canJoin(view('paid'), start + 29 * 60_000), false);
  assert.equal(canJoin(view('pending'), start), false);
});

test('the status says what the client and the consultant can do', () => {
  assert.equal(statusText(view('pending'), start), 'Waiting for Stripe to confirm the payment...');
  assert.match(statusText(view('expired'), start), /released/);
  assert.equal(statusText(view('paid'), start - 2 * 60_000), 'Paid. Starts in 2 min 0 s. You can join now.');
  assert.equal(statusText(view('paid'), start - 3600_000), 'Paid. Starts in 1 h 0 min. You can join 5 minutes before the start.');
  assert.equal(statusText(view('paid'), start + 60_000), 'Paid. In progress, 29 min 0 s left.');
  assert.equal(statusText(view('paid'), start + 30 * 60_000), 'Paid. The consultation has ended.');
});

test('the token route errors become sentences', () => {
  assert.equal(tokenError('not_paid', 403), 'The booking is not paid.');
  assert.equal(tokenError('too_early', 403), 'It is too early to join.');
  assert.equal(tokenError('ended', 409), 'The consultation has ended.');
  assert.equal(tokenError(undefined, 502), 'The server answered 502.');
});
