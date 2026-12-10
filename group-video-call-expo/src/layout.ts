// The grid's arithmetic, kept apart from React so that it can be tested. The
// same rules as the web page of the group-video-call example.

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

/** What `limit_exceeded` and other join errors mean, in words. */
export function joinError(code: string | undefined, message: string): string {
  if (code === 'limit_exceeded') return 'The meeting is full for this plan.';
  if (code === 'device_permission_denied') return 'Allow the camera and the microphone for this app in the system settings.';
  return code ? `${code}: ${message}` : message;
}
