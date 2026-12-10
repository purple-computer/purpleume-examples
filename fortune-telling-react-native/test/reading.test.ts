import assert from 'node:assert/strict';
import { test } from 'node:test';

import { clock, holdAmount, money, outcome, stepOf } from '../src/reading.ts';

test('money and the hold', () => {
  assert.equal(money(150, 'usd'), '1.50 USD');
  assert.equal(money(300, 'jpy'), '300 JPY');
  assert.equal(holdAmount(20, 150), 3000);
});

test('the clock of time together', () => {
  assert.equal(clock(0), '0:00');
  assert.equal(clock(187.9), '3:07');
  assert.equal(clock(-3), '0:00');
});

test('the steps of a reading', () => {
  assert.equal(stepOf({ status: 'pending', ended: false }), 'pay');
  assert.equal(stepOf({ status: 'authorized', ended: false }), 'join');
  assert.equal(stepOf({ status: 'authorized', ended: true }), 'charging');
  assert.equal(stepOf({ status: 'settling', ended: true }), 'charging');
  assert.equal(stepOf({ status: 'charged', ended: true }), 'done');
  assert.equal(stepOf({ status: 'released', ended: true }), 'done');
  assert.equal(stepOf({ status: 'expired', ended: true }), 'expired');
});

test('what the client paid, in words', () => {
  assert.equal(outcome({ status: 'charged', billedMinutes: 1, amount: 150, currency: 'usd' }), 'You were charged 1.50 USD for 1 minute. The rest of the hold is released.');
  assert.equal(outcome({ status: 'charged', billedMinutes: 4, amount: 600, currency: 'usd' }), 'You were charged 6.00 USD for 4 minutes. The rest of the hold is released.');
  assert.match(outcome({ status: 'released', billedMinutes: 0, amount: 0, currency: 'usd' }), /Nothing was charged/);
});
