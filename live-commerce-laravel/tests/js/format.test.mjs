import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isHost, price, readMessage, stockLine } from '../../resources/js/format.js';

const card = { id: 'mug', name: 'Mug', price: 2400, currency: 'usd', stock: 3, sold: 1 };

test('a product card counts only when the server sent it (no from)', () => {
  assert.deepEqual(readMessage({ topic: 'product', payload: JSON.stringify(card) }), { kind: 'card', card });
  assert.equal(readMessage({ topic: 'product', payload: JSON.stringify(card), from: { identity: 'viewer-1' } }), null);
  assert.equal(readMessage({ topic: 'product', payload: 'not json' }), null);
});

test('a pin counts only from the host, a comment only from a participant', () => {
  const pin = JSON.stringify({ from: 'Ana', text: 'hello' });
  assert.equal(readMessage({ topic: 'pin', payload: pin, from: { identity: 'viewer-1' } }), null);
  assert.deepEqual(readMessage({ topic: 'pin', payload: pin, from: { identity: 'host-1' } }), { kind: 'pin', pin: { from: 'Ana', text: 'hello' } });
  assert.equal(readMessage({ topic: 'comment', payload: 'hi' }), null);
  assert.deepEqual(readMessage({ topic: 'comment', payload: 'x'.repeat(300), from: { identity: 'viewer-1' }, participant: { name: 'Bo' } }).comment, { from: 'Bo', identity: 'viewer-1', text: 'x'.repeat(200) });
  assert.equal(readMessage({ topic: 'other', payload: 'x', from: { identity: 'host-1' } }), null);
});

test('the host is told by the role in the identity', () => {
  assert.equal(isHost('host-abc'), true);
  assert.equal(isHost('viewer-host-abc'), false);
  assert.equal(isHost(undefined), false);
});

test('prices in the smallest unit, and the stock line', () => {
  assert.equal(price(card, 'en-US'), '$24.00');
  assert.equal(price({ ...card, price: 2400, currency: 'jpy' }, 'en-US'), '¥2,400');
  assert.equal(stockLine(card), '3 left · 1 sold');
  assert.equal(stockLine({ ...card, stock: 0 }), 'Sold out');
});
