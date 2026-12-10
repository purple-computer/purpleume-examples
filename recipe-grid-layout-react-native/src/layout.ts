// The grid logic as plain functions: the column count that makes tiles
// largest, a stable order, and initials for a tile without video. No React
// Native here, so the tests run it in Node.

/** Columns, tile size, and whether the grid is taller than the screen. */
export type GridFit = { columns: number; tileWidth: number; tileHeight: number; scrolls: boolean };

/**
 * The grid for `count` tiles in a `width` x `height` box. Tries every column
 * count and keeps the one with the largest tile of the given aspect ratio
 * that fits. When even that tile would be narrower than `minWidth`, it keeps
 * tiles at `minWidth` instead and lets the list scroll.
 */
export function bestGrid(
  count: number,
  width: number,
  height: number,
  { aspect = 16 / 9, gap = 4, minWidth = 140 } = {},
): GridFit {
  if (count <= 0 || width <= 0 || height <= 0) return { columns: 1, tileWidth: 0, tileHeight: 0, scrolls: false };
  let best: GridFit = { columns: 1, tileWidth: 0, tileHeight: 0, scrolls: false };
  for (let cols = 1; cols <= count; cols++) {
    const rows = Math.ceil(count / cols);
    let w = (width - gap * (cols - 1)) / cols;
    let h = w / aspect;
    const maxH = (height - gap * (rows - 1)) / rows;
    if (h > maxH) {
      h = maxH;
      w = h * aspect;
    }
    if (w > best.tileWidth) best = { columns: cols, tileWidth: w, tileHeight: h, scrolls: false };
  }
  if (best.tileWidth >= minWidth) return best;
  const columns = Math.max(1, Math.floor((width + gap) / (minWidth + gap)));
  const tileWidth = (width - gap * (columns - 1)) / columns;
  return { columns, tileWidth, tileHeight: tileWidth / aspect, scrolls: true };
}

/**
 * The order of the tiles: you first, everyone else in the order they were
 * first seen. The numbers never change, so tiles do not jump when somebody
 * leaves.
 */
export class TileOrder {
  private seq = new Map<string, number>();
  private next = 0;

  order(you: string, others: Iterable<string>): string[] {
    const ids = [...others];
    for (const id of ids) if (!this.seq.has(id)) this.seq.set(id, this.next++);
    ids.sort((a, b) => this.seq.get(a)! - this.seq.get(b)!);
    return [you, ...ids];
  }
}

/** Up to two initials for a tile without video. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter((w) => w !== '');
  if (words.length === 0) return '?';
  return words
    .slice(0, 2)
    .map((w) => String.fromCodePoint(w.codePointAt(0)!).toUpperCase())
    .join('');
}

/** The identities among the viewable items of the FlatList. */
export function visibleKeys(items: readonly { key: string; isViewable: boolean }[]): Set<string> {
  return new Set(items.filter((i) => i.isViewable).map((i) => i.key));
}
