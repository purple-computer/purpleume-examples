import assert from 'node:assert/strict';
import { test } from 'node:test';

import { bestGrid, initials, TileOrder, visibleKeys } from '../src/layout.ts';

test('one person fills the width', () => {
  const fit = bestGrid(1, 400, 800, { gap: 0 });
  assert.equal(fit.columns, 1);
  assert.equal(fit.tileWidth, 400);
  assert.equal(fit.scrolls, false);
});

test('a phone in portrait stacks two people, in landscape puts them side by side', () => {
  assert.equal(bestGrid(2, 400, 800).columns, 1);
  assert.equal(bestGrid(2, 800, 400).columns, 2);
});

test('the chosen tile fits the box', () => {
  for (const [n, w, h] of [
    [3, 400, 800],
    [5, 800, 400],
    [9, 1000, 700],
  ]) {
    const fit = bestGrid(n, w, h, { gap: 4 });
    const rows = Math.ceil(n / fit.columns);
    assert.ok(fit.columns * fit.tileWidth + (fit.columns - 1) * 4 <= w + 1e-9, `${n} width`);
    assert.ok(rows * fit.tileHeight + (rows - 1) * 4 <= h + 1e-9, `${n} height`);
    assert.ok(Math.abs(fit.tileWidth / fit.tileHeight - 16 / 9) < 1e-9);
  }
});

test('too many people for the screen: tiles keep a minimum width and the list scrolls', () => {
  const fit = bestGrid(30, 400, 700, { minWidth: 140, gap: 4 });
  assert.equal(fit.scrolls, true);
  assert.equal(fit.columns, 2);
  assert.ok(fit.tileWidth >= 140);
});

test('nothing to lay out', () => {
  assert.deepEqual(bestGrid(0, 400, 800), { columns: 1, tileWidth: 0, tileHeight: 0, scrolls: false });
  assert.equal(bestGrid(3, 0, 0).tileWidth, 0);
});

test('you first, the others in the order they came, and nobody jumps when someone leaves', () => {
  const order = new TileOrder();
  assert.deepEqual(order.order('me', ['b', 'a']), ['me', 'b', 'a']);
  assert.deepEqual(order.order('me', ['a', 'c', 'b']), ['me', 'b', 'a', 'c']);
  assert.deepEqual(order.order('me', ['c', 'a']), ['me', 'a', 'c']);
});

test('initials', () => {
  assert.equal(initials('ada lovelace'), 'AL');
  assert.equal(initials('  Bea  '), 'B');
  assert.equal(initials('Ana María Pérez'), 'AM');
  assert.equal(initials(''), '?');
  assert.equal(initials('😀 smile'), '😀S');
});

test('the visible keys come from the viewable items only', () => {
  assert.deepEqual(
    [...visibleKeys([{ key: 'a', isViewable: true }, { key: 'b', isViewable: false }, { key: 'c', isViewable: true }])],
    ['a', 'c'],
  );
});
