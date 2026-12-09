import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { fakeRest, freshKv, host, request, viewer, viewer2 } from './helpers';
import { POST as buy } from '../app/api/buy/route';
import { GET as current, POST as show } from '../app/api/show/route';
import type { Card } from '../lib/products';

beforeEach(() => void freshKv());

const sentCards = (sent: unknown[][]) => sent.map(([room, m]) => ({ room, ...(m as { topic: string; payload: string }) })).map((m) => ({ room: m.room, topic: m.topic, card: JSON.parse(m.payload) as Card }));

test('Show now sends the card from the catalog to everyone, and late viewers read it', async () => {
  const rest = fakeRest();
  const res = await show(request('/api/show', host, { productId: 'teapot' }));
  assert.equal(res.status, 200);
  const [m] = sentCards(rest.sent);
  assert.equal(m.room, 'shop-test');
  assert.equal(m.topic, 'product');
  assert.deepEqual(m.card, { id: 'teapot', name: 'Cast-iron teapot, 0.8 l', price: 6800, currency: 'usd', stock: 12, sold: 0 });
  assert.equal((rest.sent[0][1] as { to?: unknown }).to, undefined);
  assert.equal((await (await current(request('/api/show', viewer, undefined, 'GET'))).json()).card.id, 'teapot');
});

test('viewers cannot show products, and unknown products are refused', async () => {
  const rest = fakeRest();
  assert.equal((await show(request('/api/show', viewer, { productId: 'teapot' }))).status, 403);
  assert.equal((await show(request('/api/show', null, { productId: 'teapot' }))).status, 401);
  assert.equal((await show(request('/api/show', host, { productId: 'nope' }))).status, 404);
  assert.equal(rest.sent.length, 0);
});

test('a purchase updates the stock and sold count on every card', async () => {
  const rest = fakeRest();
  await show(request('/api/show', host, { productId: 'mug' }));
  const res = await buy(request('/api/buy', viewer, { productId: 'mug' }));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.match(body.order.id, /^ord_/);
  assert.equal(body.order.buyer, 'viewer-v1');
  assert.equal(body.order.amount, 2400);
  const last = sentCards(rest.sent).at(-1)!;
  assert.deepEqual([last.card.stock, last.card.sold], [29, 1]);
});

test('only the product on screen can be bought, and never more than the stock', async () => {
  fakeRest();
  await show(request('/api/show', host, { productId: 'tray' }));
  assert.equal((await buy(request('/api/buy', viewer, { productId: 'mug' }))).status, 409);
  // Eight trays, ten buyers at the same moment: eight orders.
  const results = await Promise.all(Array.from({ length: 10 }, (_, i) => buy(request('/api/buy', i % 2 ? viewer : viewer2, { productId: 'tray' }))));
  assert.equal(results.filter((r) => r.status === 200).length, 8);
  assert.equal(results.filter((r) => r.status === 409).length, 2);
});

test('the room not being open yet does not stop Show now', async () => {
  fakeRest('not_found');
  assert.equal((await show(request('/api/show', host, { productId: 'mug' }))).status, 200);
});
