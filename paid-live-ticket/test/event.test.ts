import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ConfigError } from '../lib/errors';
import { doors, formatPrice, onSale, readEvent } from '../lib/event';

const T = Date.UTC(2030, 0, 31, 19, 0);

test('the event comes from the environment, with defaults', () => {
  const e = readEvent({ TICKET_PRICE: '1500' });
  assert.equal(e.title, 'Live show');
  assert.equal(e.room, 'live-show');
  assert.equal(e.currency, 'usd');
  assert.equal(e.capacity, 9);
  assert.equal(e.startsAt, null);
  assert.equal(formatPrice(e), '$15.00');
});

test('a missing or wrong setting is a ConfigError that says what to set', () => {
  assert.throws(() => readEvent({}), ConfigError);
  assert.throws(() => readEvent({ TICKET_PRICE: '12.5' }), /TICKET_PRICE/);
  assert.throws(() => readEvent({ TICKET_PRICE: '1500', EVENT_ROOM: 'a room' }), /EVENT_ROOM/);
  assert.throws(() => readEvent({ TICKET_PRICE: '1500', EVENT_STARTS_AT: 'tomorrow' }), /EVENT_STARTS_AT/);
  assert.throws(() => readEvent({ TICKET_PRICE: '1500', TICKETS_MAX: '0' }), /TICKETS_MAX/);
});

test('the doors open 30 minutes before the start and close at the end', () => {
  const e = readEvent({ TICKET_PRICE: '1500', EVENT_STARTS_AT: new Date(T).toISOString(), EVENT_HOURS: '2' });
  assert.deepEqual(doors(e, T - 31 * 60_000), { open: false, why: 'not_yet', opensAt: T - 30 * 60_000 });
  assert.deepEqual(doors(e, T - 30 * 60_000), { open: true, closesAt: T + 2 * 3600_000 });
  assert.deepEqual(doors(e, T + 2 * 3600_000), { open: false, why: 'over', opensAt: null });
  assert.equal(onSale(e, T + 3600_000), true);
  assert.equal(onSale(e, T + 2 * 3600_000), false);
});

test('a show without a start time is always open', () => {
  const e = readEvent({ TICKET_PRICE: '1500' });
  assert.deepEqual(doors(e, T), { open: true, closesAt: null });
  assert.equal(onSale(e, T), true);
});

test('zero-decimal currencies are shown in whole units', () => {
  assert.equal(formatPrice(readEvent({ TICKET_PRICE: '1500', CURRENCY: 'JPY' })), '¥1,500');
});
