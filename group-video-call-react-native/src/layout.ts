// The grid's arithmetic and what takes the large area, kept apart from the
// views so that the tests run them in Node. The columns and pages are the
// ones of the web page (../group-video-call/lib/layout.ts).

/** Tiles on one page of the grid. Past this, the grid has pages. */
export const PAGE_SIZE = 9;

/** Columns for `n` tiles: 1, 2, 2, 2, 3, 3, 3, 3, 3 ... */
export function columns(n: number): number {
  return Math.max(1, Math.ceil(Math.sqrt(n)));
}

/** How many pages `n` tiles fill. */
export function pageCount(n: number, size = PAGE_SIZE): number {
  return Math.max(1, Math.ceil(n / size));
}

/** The tiles of page `page` (from 0), moved back to the last page when people left. */
export function pageOf<T>(items: readonly T[], page: number, size = PAGE_SIZE): { items: T[]; page: number } {
  const last = pageCount(items.length, size) - 1;
  const p = Math.min(Math.max(0, page), last);
  return { items: items.slice(p * size, (p + 1) * size), page: p };
}

/** What the large area shows: a shared screen first, then the tile someone tapped, or nothing (the grid). */
export type Stage = { kind: 'screen'; identity: string } | { kind: 'spotlight'; identity: string } | null;

/**
 * The large area. A screen shared from a browser (or an Android app) takes it
 * for everyone. Without one, a tapped tile does, on this phone only, as long
 * as that person is still in the meeting.
 */
export function stageFor(people: readonly { identity: string; sharing: boolean }[], spotlight: string | null): Stage {
  const presenter = people.find((p) => p.sharing);
  if (presenter) return { kind: 'screen', identity: presenter.identity };
  if (spotlight && people.some((p) => p.identity === spotlight)) return { kind: 'spotlight', identity: spotlight };
  return null;
}

/** The spotlight after a tap: tapping the spotlighted tile again goes back to the grid. */
export function toggleSpotlight(current: string | null, tapped: string): string | null {
  return current === tapped ? null : tapped;
}

/** The colour of a tile's connection dot. */
export function qualityColour(quality: string): string {
  switch (quality) {
    case 'excellent':
    case 'good':
      return '#3fb950';
    case 'poor':
      return '#d29922';
    default:
      return '#f85149';
  }
}
