// Recovers events that the receiver missed, for example while it was down or
// while its endpoint was disabled. Reads GET /v1/events and handles every event
// whose id is not in the store yet.
//
//   npm run catch-up                       since the last event handled
//   npm run catch-up -- 2026-12-01T00:00Z  since a time of your choice
import { pathToFileURL } from 'node:url';

import { PurpleumeClient } from '@purpleume/server';
import { handleEvent } from './handle-event.mjs';
import { openSeenEvents } from './seen-events.mjs';

// Deliveries are not ordered and are retried for about 24 hours, so an event
// older than the newest one handled may still be missing. Look back this far
// before it; the store skips what was already handled.
const MARGIN_SECONDS = 24 * 3600;
// Events are kept for 30 days.
const MAX_AGE_SECONDS = 30 * 24 * 3600 - 60;

export async function catchUp({ client, seenEvents, since, handle = handleEvent }) {
  const now = Date.now() / 1000;
  if (!since) {
    const latest = seenEvents.latestCreated();
    since = new Date(1000 * Math.max(now - MAX_AGE_SECONDS, (latest ?? now) - MARGIN_SECONDS));
  }
  let listed = 0;
  let handled = 0;
  // listAll fetches the pages one after another, oldest event first.
  for await (const event of client.events.listAll({ since, limit: 200 })) {
    listed++;
    if (await seenEvents.handleOnce(event, (e) => handle(e, 'catch-up'))) handled++;
  }
  return { since, listed, handled };
}

// Run as a script (server.mjs imports catchUp instead).
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const apiSecret = process.env.PURPLEUME_API_SECRET;
  if (!apiSecret) {
    console.error('Set PURPLEUME_API_SECRET in .env (see .env.example).');
    process.exit(1);
  }
  const seenEvents = await openSeenEvents(process.env.SEEN_EVENTS_FILE || 'seen-events.jsonl');
  const since = process.argv[2] ? new Date(process.argv[2]) : undefined;
  if (since && Number.isNaN(since.getTime())) {
    console.error(`Not a time: ${process.argv[2]}`);
    process.exit(1);
  }
  const result = await catchUp({ client: new PurpleumeClient({ apiSecret }), seenEvents, since });
  console.log(`Since ${result.since.toISOString()}: ${result.listed} events listed, ${result.handled} handled now, ${result.listed - result.handled} handled before.`);
}
