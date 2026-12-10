import assert from 'node:assert/strict';
import { test } from 'node:test';

import { clockOffset, countdown, money, stepOf, tokenRefusal } from '../src/booking.ts';

test('money in the smallest unit of the currency', () => {
  assert.equal(money(5000, 'usd'), '50.00 USD');
  assert.equal(money(199, 'eur'), '1.99 EUR');
  assert.equal(money(3000, 'jpy'), '3000 JPY');
});

test('countdown', () => {
  assert.equal(countdown(2 * 3600_000 + 5 * 60_000), '2 h 05 min');
  assert.equal(countdown(4 * 60_000 + 9_000), '4 min 09 s');
  assert.equal(countdown(-5), '0 min 00 s');
});

test('the steps of a booking, by the server clock', () => {
  const b = { joinFrom: 1_000, end: 5_000 };
  assert.equal(stepOf({ ...b, status: 'pending' }, 0), 'pay');
  assert.equal(stepOf({ ...b, status: 'expired' }, 0), 'expired');
  assert.equal(stepOf({ ...b, status: 'paid' }, 999), 'early');
  assert.equal(stepOf({ ...b, status: 'paid' }, 1_000), 'join');
  assert.equal(stepOf({ ...b, status: 'paid' }, 5_000), 'over');
  assert.equal(clockOffset(10_000, 9_000), 1_000);
});

test('refusals in words', () => {
  assert.match(tokenRefusal('not_paid'), /payment/);
  assert.match(tokenRefusal('too_early'), /five minutes/);
  assert.match(tokenRefusal('ended'), /ended/);
  assert.equal(tokenRefusal('other'), 'other');
});
