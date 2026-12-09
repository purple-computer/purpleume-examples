'use client';

/** A time from the database (UTC milliseconds), shown in the viewer's own time zone. */
export function When({ ms }: { ms: number }) {
  return <time dateTime={new Date(ms).toISOString()} suppressHydrationWarning>{new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</time>;
}
