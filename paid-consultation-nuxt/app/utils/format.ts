// Formatting for the pages, in the visitor's own language and time zone.
// Nuxt auto-imports these into the pages and components.

export function formatTime(ms: number): string {
  return new Date(ms).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function formatClock(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/** A price in cents, as money in the currency. */
export function formatPrice(cents: number, currency: string): string {
  return new Intl.NumberFormat([], { style: 'currency', currency }).format(cents / 100);
}

export function minutesOf(slot: { start: number; end: number }): number {
  return Math.round((slot.end - slot.start) / 60_000);
}

export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h} h ${m} min`;
  if (m > 0) return `${m} min ${sec} s`;
  return `${sec} s`;
}

/** The message in a $fetch error: the route's JSON { error }, or the status. */
export function errorText(err: unknown): string {
  const e = err as { data?: { error?: string }; statusCode?: number; message?: string } | null;
  if (e?.data?.error) return e.data.error;
  if (e?.statusCode) return `The server answered ${e.statusCode}.`;
  return e?.message ?? String(err);
}
