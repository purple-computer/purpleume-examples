import { test } from 'node:test';
import assert from 'node:assert/strict';

import { bestGrid, pageOf, perPageFrom, initials } from '../public/layout.js';

test('one tile fills the width of a wide box', () => {
  const g = bestGrid(1, 1600, 900, { gap: 0 });
  assert.deepEqual(g, { columns: 1, rows: 1, tileWidth: 1600, tileHeight: 900 });
});

test('two tiles side by side in a wide box, stacked in a tall one', () => {
  assert.equal(bestGrid(2, 1600, 600).columns, 2);
  assert.equal(bestGrid(2, 400, 900).columns, 1);
});

test('four tiles make two by two in a 16:9 box', () => {
  const g = bestGrid(4, 1600, 900, { gap: 8 });
  assert.equal(g.columns, 2);
  assert.equal(g.rows, 2);
  assert.ok(g.tileWidth * 2 + 8 <= 1600);
  assert.ok(g.tileHeight * 2 + 8 <= 900);
});

test('the tiles always fit the box', () => {
  for (const [n, w, h] of [[3, 1000, 700], [7, 1280, 720], [9, 375, 640], [12, 1920, 1080], [25, 800, 800]]) {
    const g = bestGrid(n, w, h);
    assert.ok(g.columns * g.rows >= n, `${n} tiles have a cell each`);
    assert.ok(g.columns * g.tileWidth + (g.columns - 1) * 8 <= w, `${n} tiles fit across ${w}`);
    assert.ok(g.rows * g.tileHeight + (g.rows - 1) * 8 <= h, `${n} tiles fit down ${h}`);
  }
});

test('nothing to lay out', () => {
  assert.equal(bestGrid(0, 800, 600).rows, 0);
  assert.equal(bestGrid(3, 0, 600).tileWidth, 0);
});

test('pages keep the order and stay in range', () => {
  const list = ['a', 'b', 'c', 'd', 'e'];
  assert.deepEqual(pageOf(list, 0, 2), { items: ['a', 'b'], page: 0, pages: 3 });
  assert.deepEqual(pageOf(list, 2, 2), { items: ['e'], page: 2, pages: 3 });
  assert.deepEqual(pageOf(list, 9, 2).page, 2, 'a page past the end shows the last one');
  assert.deepEqual(pageOf(list, -1, 2).page, 0);
  assert.deepEqual(pageOf([], 0, 9), { items: [], page: 0, pages: 1 });
});

test('?per= sets the page size within 1 to 25', () => {
  assert.equal(perPageFrom('?per=4'), 4);
  assert.equal(perPageFrom(''), 9);
  assert.equal(perPageFrom('?per=0'), 9);
  assert.equal(perPageFrom('?per=100'), 9);
  assert.equal(perPageFrom('?per=2.5'), 9);
});

test('initials for the placeholder', () => {
  assert.equal(initials('Ana'), 'AN');
  assert.equal(initials('Ana Lima Souza'), 'AS');
  assert.equal(initials('  '), '?');
  assert.equal(initials(undefined), '?');
});
