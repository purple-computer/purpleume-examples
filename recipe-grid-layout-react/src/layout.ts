// The arithmetic of the grid: how many columns, how big, which page.
//
// No SDK and no DOM: useGridLayout measures the container and applies the
// result; the tests call these with numbers.

export interface Grid {
  readonly columns: number;
  readonly rows: number;
  readonly tileWidth: number;
  readonly tileHeight: number;
}

/**
 * The column count that makes the tiles largest when `count` tiles of the
 * given aspect ratio share a `width` x `height` box with `gap` pixels between
 * them. Sizes are whole pixels.
 */
export function bestGrid(count: number, width: number, height: number, { aspect = 16 / 9, gap = 8 } = {}): Grid {
  if (count <= 0 || width <= 0 || height <= 0) return { columns: 1, rows: 0, tileWidth: 0, tileHeight: 0 };
  let best: Grid = { columns: 1, rows: count, tileWidth: 0, tileHeight: 0 };
  for (let columns = 1; columns <= count; columns++) {
    const rows = Math.ceil(count / columns);
    // The widest tile that fits across, and the tallest that fits down;
    // the aspect ratio decides which one limits.
    const byWidth = (width - gap * (columns - 1)) / columns;
    const byHeight = ((height - gap * (rows - 1)) / rows) * aspect;
    const tileWidth = Math.floor(Math.min(byWidth, byHeight));
    if (tileWidth > best.tileWidth) best = { columns, rows, tileWidth, tileHeight: Math.floor(tileWidth / aspect) };
  }
  return best;
}

/** One page of `list`, with `page` kept in range. */
export function pageOf<T>(list: readonly T[], page: number, perPage: number): { items: readonly T[]; page: number; pages: number } {
  const pages = Math.max(1, Math.ceil(list.length / perPage));
  const p = Math.min(Math.max(0, page), pages - 1);
  return { items: list.slice(p * perPage, (p + 1) * perPage), page: p, pages };
}

/** The page size from `?per=` in the address, 1 to 25, else the default. */
export function perPageFrom(search: string, fallback = 9): number {
  const n = Number(new URLSearchParams(search).get('per'));
  return Number.isInteger(n) && n >= 1 && n <= 25 ? n : fallback;
}

/** Up to two initials for a placeholder tile. */
export function initials(name: string | undefined): string {
  const words = String(name ?? '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  const chars = words.length === 1 ? [...words[0]].slice(0, 2) : [[...words[0]][0], [...words[words.length - 1]][0]];
  return chars.join('').toUpperCase();
}
