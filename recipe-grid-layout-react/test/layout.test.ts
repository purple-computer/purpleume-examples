// @vitest-environment node
import { describe, expect, test } from 'vitest';

import { bestGrid, initials, pageOf, perPageFrom } from '../src/layout';

describe('bestGrid', () => {
  test('one tile fills the width of a wide box', () => {
    expect(bestGrid(1, 1600, 900, { gap: 0 })).toEqual({ columns: 1, rows: 1, tileWidth: 1600, tileHeight: 900 });
  });

  test('four tiles in a 16:9 box make two by two', () => {
    const g = bestGrid(4, 1600, 900, { gap: 0 });
    expect([g.columns, g.rows]).toEqual([2, 2]);
    expect(g.tileWidth).toBe(800);
  });

  test('a tall narrow box stacks the tiles', () => {
    expect(bestGrid(3, 400, 1200).columns).toBe(1);
  });

  test('tiles always fit, with the gaps', () => {
    for (const n of [2, 5, 7, 9, 13, 25]) {
      const g = bestGrid(n, 1280, 720);
      expect(g.columns * g.tileWidth + (g.columns - 1) * 8).toBeLessThanOrEqual(1280);
      expect(g.rows * g.tileHeight + (g.rows - 1) * 8).toBeLessThanOrEqual(720);
      expect(g.columns * g.rows).toBeGreaterThanOrEqual(n);
    }
  });

  test('nothing to lay out', () => {
    expect(bestGrid(0, 800, 600).tileWidth).toBe(0);
    expect(bestGrid(3, 0, 600).tileWidth).toBe(0);
  });
});

describe('pages, page size and initials', () => {
  test('pageOf keeps the page in range', () => {
    const list = Array.from({ length: 20 }, (_, i) => i);
    expect(pageOf(list, 0, 9)).toEqual({ items: list.slice(0, 9), page: 0, pages: 3 });
    expect(pageOf(list, 5, 9).page).toBe(2);
    expect(pageOf(list, 2, 9).items).toEqual([18, 19]);
    expect(pageOf([], 3, 9)).toEqual({ items: [], page: 0, pages: 1 });
  });

  test('?per= from 1 to 25, else the default', () => {
    expect(perPageFrom('?per=4')).toBe(4);
    expect(perPageFrom('?per=26')).toBe(9);
    expect(perPageFrom('?per=abc')).toBe(9);
    expect(perPageFrom('')).toBe(9);
  });

  test('initials', () => {
    expect(initials('Ana Lima')).toBe('AL');
    expect(initials('bo')).toBe('BO');
    expect(initials('  ')).toBe('?');
    expect(initials(undefined)).toBe('?');
  });
});
