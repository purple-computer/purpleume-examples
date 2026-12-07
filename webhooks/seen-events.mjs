// Remembers which events have been handled, so that a repeated delivery, or an
// event that arrives both by webhook and by catch-up, is handled only once.
//
// The ids are kept in memory and appended to a file, one JSON line per event,
// so they survive a restart. That is enough for one process on one machine.
// With several instances, or on a platform without a lasting disk (serverless,
// most containers), use your database instead: a table with a unique index on
// the event id, and handle the event in the same transaction as the insert.
// A store in memory alone forgets everything on restart, and a delivery that is
// retried after the restart is then handled again.
import { appendFile, readFile, writeFile } from 'node:fs/promises';

// Events can be listed for 30 days; an id older than that cannot come back.
const KEEP_SECONDS = 30 * 24 * 3600;

export async function openSeenEvents(file) {
  /** id -> created (Unix seconds) */
  const seen = new Map();
  /** ids being handled right now, so that two copies arriving together are not both handled */
  const inFlight = new Set();

  try {
    for (const line of (await readFile(file, 'utf8')).split('\n')) {
      if (!line.trim()) continue;
      const { id, created } = JSON.parse(line);
      seen.set(id, created);
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }

  // Drop old ids when the file is opened, so it does not grow for ever.
  const cutoff = Date.now() / 1000 - KEEP_SECONDS;
  const before = seen.size;
  for (const [id, created] of seen) if (created < cutoff) seen.delete(id);
  if (seen.size < before) {
    await writeFile(file, [...seen].map(([id, created]) => JSON.stringify({ id, created }) + '\n').join(''));
  }

  return {
    /**
     * Runs handle(event) unless this event id was handled before or is being
     * handled now. Returns false for a duplicate. If handle throws, the id is
     * not recorded, so a retry or the next catch-up handles the event again.
     */
    async handleOnce(event, handle) {
      if (seen.has(event.id) || inFlight.has(event.id)) return false;
      inFlight.add(event.id);
      try {
        await handle(event);
        await appendFile(file, JSON.stringify({ id: event.id, created: event.created }) + '\n');
        seen.set(event.id, event.created);
        return true;
      } finally {
        inFlight.delete(event.id);
      }
    },

    /** The `created` time of the newest event handled, or null. */
    latestCreated() {
      let latest = null;
      for (const created of seen.values()) if (latest === null || created > latest) latest = created;
      return latest;
    },
  };
}
