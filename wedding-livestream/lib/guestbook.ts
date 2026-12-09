// The guest book: kept on the server for the couple, and sent to everyone
// watching as it is written.
import type { Kv } from './kv';
import type { Entry } from './shared';

const KEEP = 2000;

export async function saveEntry(store: Kv, room: string, entry: Entry): Promise<void> {
  await store.push(`guestbook:${room}`, entry, KEEP);
}

/** Every entry, oldest first. */
export async function entries(store: Kv, room: string): Promise<Entry[]> {
  return (await store.list<Entry>(`guestbook:${room}`)).reverse();
}

/** Entries allowed per guest in ten minutes. */
const PER_TEN_MINUTES = 5;

/** Counts an entry; true once this guest has written too many. */
export async function tooManyEntries(store: Kv, guestId: string): Promise<boolean> {
  const window = Math.floor(Date.now() / 600_000);
  return (await store.incr(`entries:${guestId}:${window}`, 600)) > PER_TEN_MINUTES;
}
