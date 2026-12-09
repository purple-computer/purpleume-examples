import assert from 'node:assert/strict';
import { test } from 'node:test';

import { amountOf, applyBid, minimumBid, parseState, type Lot } from '../lib/auction';
import { MemoryStore } from '../lib/store';

const lot: Lot = { item: 'Vase', startPrice: 100, increment: 10, status: 'open', high: null, bids: 0 };
const bid = (amount: number, bidder = 'b-1') => ({ amount, bidder, name: bidder, at: 0 });

test('the first bid is at least the starting price, later ones at least one increment above the leader', () => {
  assert.equal(minimumBid(lot), 100);
  assert.deepEqual(applyBid(lot, bid(99)), { ok: false, reason: 'too_low', minimum: 100 });
  const first = applyBid(lot, bid(100));
  assert.ok(first.ok);
  assert.equal(minimumBid(first.lot), 110);
  assert.deepEqual(applyBid(first.lot, bid(109, 'b-2')), { ok: false, reason: 'too_low', minimum: 110 });
  const second = applyBid(first.lot, bid(150, 'b-2'));
  assert.ok(second.ok);
  assert.equal(second.lot.high?.bidder, 'b-2');
  assert.equal(second.lot.bids, 2);
  assert.deepEqual(applyBid({ ...lot, status: 'sold' }, bid(1000)), { ok: false, reason: 'no_open_lot' });
  assert.deepEqual(applyBid(null, bid(1000)), { ok: false, reason: 'no_open_lot' });
});

test('amounts are whole and positive', () => {
  for (const bad of [0, -5, 1.5, '100', NaN, Infinity, 2e9, null]) assert.equal(amountOf(bad), null, String(bad));
  assert.equal(amountOf(250), 250);
});

test('the store: one open lot at a time, every change numbered, two equal bids cannot both win', async () => {
  const s = new MemoryStore();
  assert.deepEqual(await s.state(), { seq: 0, lot: null });
  assert.equal((await s.placeBid(bid(100))).ok, false);
  assert.equal((await s.openLot('Vase', 100, 10))?.seq, 1);
  assert.equal(await s.openLot('Chair', 50, 5), null);

  const [a, b] = await Promise.all([s.placeBid(bid(100, 'b-a')), s.placeBid(bid(100, 'b-b'))]);
  assert.equal(a.ok, true);
  assert.deepEqual(b, { ok: false, reason: 'too_low', minimum: 110 });
  assert.equal((await s.state()).seq, 2);

  const closed = await s.closeLot();
  assert.equal(closed?.lot?.status, 'sold');
  assert.equal(closed?.lot?.high?.bidder, 'b-a');
  assert.equal(closed?.seq, 3);
  assert.equal(await s.closeLot(), null);
  // A bid after the hammer is refused.
  assert.deepEqual(await s.placeBid(bid(500)), { ok: false, reason: 'no_open_lot' });

  await s.openLot('Chair', 50, 5);
  assert.equal((await s.closeLot())?.lot?.status, 'unsold');
});

test('only well-formed auction messages are read', () => {
  assert.deepEqual(parseState('{"seq":3,"lot":null}'), { seq: 3, lot: null });
  for (const bad of ['', 'x', '{}', '{"seq":"3","lot":null}', '{"seq":3,"lot":5}']) assert.equal(parseState(bad), null, bad);
});
