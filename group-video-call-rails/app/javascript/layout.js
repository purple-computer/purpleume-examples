// The grid's arithmetic, kept apart from the page so that it can be tested.

/** Tiles on one page of the grid. Past this, the grid has pages. */
export const PAGE_SIZE = 9;

/** Columns for `n` tiles: 1, 2, 2, 2, 3, 3, 3, 3, 3 ... */
export function columns(n) {
  return Math.max(1, Math.ceil(Math.sqrt(n)));
}

/** How many pages `n` tiles fill. */
export function pageCount(n, size = PAGE_SIZE) {
  return Math.max(1, Math.ceil(n / size));
}

/** The tiles of page `page` (from 0), moved back to the last page when people left. */
export function pageOf(items, page, size = PAGE_SIZE) {
  const last = pageCount(items.length, size) - 1;
  const p = Math.min(Math.max(0, page), last);
  return { items: items.slice(p * size, (p + 1) * size), page: p };
}
