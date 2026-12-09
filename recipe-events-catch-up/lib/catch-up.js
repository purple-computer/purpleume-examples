// The catch-up: read GET /v1/events from where the last run stopped, and hand
// every event that neither path has handled yet to handleEvent, oldest first.
//
// A page's nextCursor leads to the next page of the same list, and the last
// page has none. So between runs the position is a time: caughtUp, the
// created time of the newest event read. The next run asks for events since
// caughtUp minus a look-back, which also picks up an event stored a little
// after its created time, and the ids already handled are skipped.

export const RETENTION_SECONDS = 30 * 24 * 3600; // events are kept 30 days
export const DEFAULTS = {
  lookbackSeconds: 600, // start 10 minutes before the newest event read
  firstRunSeconds: 24 * 3600, // with nothing read yet, the last 24 hours
  maxPages: 25, // 5,000 events per run; the next run continues from there
};

/** Where the next run starts, as a Date. */
export async function startFrom(store, nowMs, opts = DEFAULTS) {
  const now = Math.floor(nowMs / 1000);
  const caughtUp = await store.caughtUp();
  let since = caughtUp ? caughtUp - opts.lookbackSeconds : now - opts.firstRunSeconds;
  // Older than the retention would be refused: start at the oldest kept event.
  since = Math.max(since, now - RETENTION_SECONDS + 60);
  return new Date(since * 1000);
}

/** One event through the shared claim, by either path. True when it ran now. */
export async function handleOnce(store, event, handle, source) {
  if ((await store.claim(event.id)) !== 'claimed') return false;
  try {
    await handle(event, source);
  } catch (err) {
    await store.release(event.id);
    throw err;
  }
  await store.done(event.id);
  return true;
}

/**
 * Runs one catch-up. `client` is a PurpleumeClient; the tests pass one that
 * talks to a fake API. Returns what it did; throws when the API or the
 * handler fails, after keeping the position of what it finished.
 */
export async function catchUp({ client, store, handle, now = Date.now(), since, opts = DEFAULTS }) {
  const token = await store.lock();
  if (!token) return { skipped: 'another run is in progress' };
  const result = { since: null, pages: 0, listed: 0, handled: 0, more: false };
  try {
    const from = since ?? (await startFrom(store, now, opts));
    result.since = from.toISOString();
    // purpleume:excerpt start
    let cursor;
    do {
      // Oldest first, 200 a page. nextCursor is null on the last page.
      const page = await client.events.list({ since: from, cursor, limit: 200 });
      result.pages++;
      let newest = 0;
      for (const event of page.data) {
        result.listed++;
        // Skipped when the webhook endpoint (or an earlier run) handled it.
        if (await handleOnce(store, event, handle, 'catch-up')) result.handled++;
        newest = Math.max(newest, event.created);
      }
      // The whole page is handled, now or before: a later run may start
      // after it. If a handler threw, this line was not reached, and the next
      // run reads the page again; the ids done in it are skipped.
      if (newest) await store.setCaughtUp(newest);
      cursor = page.nextCursor ?? undefined;
    } while (cursor && result.pages < opts.maxPages);
    // purpleume:excerpt end
    result.more = Boolean(cursor);
    return result;
  } finally {
    await store.unlock(token);
  }
}
