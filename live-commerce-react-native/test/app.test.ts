import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ServerError, ShowServer } from '../src/api.ts';
import { PRODUCTS } from '../src/catalog.ts';
import { addComment, isHost, MAX_COMMENTS, price, readMessage, stockLine, type Card, type Comment } from '../src/show.ts';
import { describeError, describeLeft } from '../src/words.ts';

type Call = { url: string; method: string; credentials: string; body?: string };

function server(status: number, body: unknown) {
  const calls: Call[] = [];
  const api = new ShowServer('http://127.0.0.1:3000', async (url, init) => {
    calls.push({ url, method: init.method, credentials: init.credentials, body: init.body });
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  });
  return { api, calls };
}

const card: Card = { id: 'mug', name: 'Stoneware mug, indigo glaze', price: 2400, currency: 'usd', stock: 30, sold: 0 };

test('every request carries the cookie', async () => {
  const { api, calls } = server(200, { role: 'viewer', token: 'tok', card, order: { id: 'ord_1234567890abcdef' } });
  await api.join('Ana', '');
  await api.token();
  await api.currentCard();
  await api.show('mug');
  await api.buy('mug');
  assert.deepEqual(
    calls.map((c) => [c.method, c.url.replace('http://127.0.0.1:3000', ''), c.credentials]),
    [
      ['POST', '/api/join', 'include'],
      ['POST', '/api/token', 'include'],
      ['GET', '/api/show', 'include'],
      ['POST', '/api/show', 'include'],
      ['POST', '/api/buy', 'include'],
    ],
  );
  // No passcode is sent when the field is empty: the server makes you a viewer.
  assert.deepEqual(JSON.parse(calls[0].body!), { name: 'Ana' });
  assert.deepEqual(JSON.parse(calls[3].body!), { productId: 'mug' });
  // The host's phone sends a product id, never a price.
  assert.deepEqual(Object.keys(JSON.parse(calls[4].body!)), ['productId']);
});

test('join: the role is the server\'s', async () => {
  assert.equal(await server(200, { role: 'host', name: 'Kai' }).api.join('Kai', 'passcode-of-twelve'), 'host');
  assert.equal(await server(200, { role: 'viewer', name: 'Ana' }).api.join('Ana', ''), 'viewer');
  await assert.rejects(server(403, { error: 'wrong host passcode' }).api.join('Kai', 'nope'), /wrong host passcode/);
});

test('buy: the order id and the new card; errors say why', async () => {
  const done = await server(200, { order: { id: 'ord_1' }, card: { ...card, stock: 29, sold: 1 } }).api.buy('mug');
  assert.equal(done.orderId, 'ord_1');
  assert.equal(done.card.stock, 29);
  await assert.rejects(server(409, { error: 'sold out' }).api.buy('mug'), (err: unknown) => {
    assert.ok(err instanceof ServerError);
    assert.equal(err.status, 409);
    assert.equal(err.message, 'sold out');
    return true;
  });
});

test('an unreachable server says where it looked', async () => {
  const api = new ShowServer('http://127.0.0.1:3000', async () => {
    throw new TypeError('Network request failed');
  });
  await assert.rejects(api.token(), /Cannot reach the show server at http:\/\/127\.0\.0\.1:3000/);
});

test('a card counts only from the server (no from)', () => {
  assert.deepEqual(readMessage({ topic: 'product', payload: JSON.stringify(card) }), { card });
  assert.equal(readMessage({ topic: 'product', payload: JSON.stringify(card), from: { identity: 'viewer-x' } }), null);
  assert.equal(readMessage({ topic: 'product', payload: '{"id":"mug"}' }), null);
  assert.equal(readMessage({ topic: 'product', payload: 'not json' }), null);
});

test('comments from people, cut to 200 characters', () => {
  const change = readMessage({ topic: 'comment', payload: 'x'.repeat(300), from: { identity: 'viewer-1' }, name: 'Ana' });
  assert.deepEqual(change, { comment: { from: 'Ana', identity: 'viewer-1', text: 'x'.repeat(200) } });
  // Without a name, the identity.
  assert.deepEqual(readMessage({ topic: 'comment', payload: 'hi', from: { identity: 'viewer-2' } }), {
    comment: { from: 'viewer-2', identity: 'viewer-2', text: 'hi' },
  });
  assert.equal(readMessage({ topic: 'comment', payload: 'from the server' }), null);
});

test('a pin counts only from the host', () => {
  const payload = JSON.stringify({ from: 'Ana', text: 'Is it dishwasher safe?' });
  assert.deepEqual(readMessage({ topic: 'pin', payload, from: { identity: 'host-1' } }), { pinned: { from: 'Ana', text: 'Is it dishwasher safe?' } });
  assert.equal(readMessage({ topic: 'pin', payload, from: { identity: 'viewer-1' } }), null);
  assert.equal(readMessage({ topic: 'pin', payload: '{"from":1}', from: { identity: 'host-1' } }), null);
  assert.equal(readMessage({ topic: 'other', payload }), null);
  assert.ok(isHost('host-abc'));
  assert.ok(!isHost('viewer-host-abc'));
});

test('the comment list keeps the last 50', () => {
  let list: Comment[] = [];
  for (let i = 0; i < 60; i++) list = addComment(list, { key: i, from: 'a', identity: 'viewer-1', text: String(i) });
  assert.equal(list.length, MAX_COMMENTS);
  assert.equal(list[0].text, '10');
  assert.equal(list.at(-1)!.text, '59');
});

test('prices in the smallest unit of the currency, and the stock line', () => {
  assert.equal(price({ price: 2400, currency: 'usd' }, 'en-US'), '$24.00');
  assert.equal(price({ price: 2400, currency: 'jpy' }, 'en-US'), '¥2,400');
  assert.equal(stockLine({ stock: 7, sold: 1 }), '7 left · 1 sold');
  assert.equal(stockLine({ stock: 0, sold: 8 }), 'Sold out');
});

test('the host\'s strip lists the server\'s products', () => {
  assert.deepEqual(
    PRODUCTS.map((p) => p.id),
    ['mug', 'teapot', 'tray'],
  );
});

test('words: errors and the end of the show', () => {
  assert.match(describeError({ code: 'limit_exceeded', message: 'x' }), /full for the plan/);
  assert.match(describeError({ code: 'limit_exceeded', reason: 'spending_limit', message: 'x' }), /spending limit/);
  assert.equal(describeError(new ServerError('join first', 401)), 'join first');
  assert.equal(describeLeft('room_closed'), 'The show has ended.');
  assert.equal(describeLeft('client_initiated'), 'You left the show.');
  assert.match(describeLeft('kicked', 'spending_limit'), /spending limit/);
});
