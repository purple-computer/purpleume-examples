// After the service was down or unreachable: reads the moderation events of
// the last hours from GET /v1/events and posts those the endpoint has not
// handled. Uses the same Redis as the endpoint, so nothing is posted twice.
//
//   node --env-file=.env catch-up.mjs        the last 6 hours
//   node --env-file=.env catch-up.mjs 24     the last 24 hours (events are kept 30 days)
import { PurpleumeClient } from '@purpleume/server';

import { handleEvent } from './lib/alerts.js';
import { store } from './lib/store.js';

const TYPES = ['moderation.flagged', 'moderation.unavailable', 'moderation.recovered', 'moderation.paused', 'moderation.resumed'];

if (!process.env.PURPLEUME_API_SECRET) {
  console.error('Set PURPLEUME_API_SECRET (see .env.example)');
  process.exit(2);
}
const hours = Number(process.argv[2] ?? 6);
const since = new Date(Date.now() - hours * 3600_000);
const client = new PurpleumeClient({ apiSecret: process.env.PURPLEUME_API_SECRET });
const s = store();

// Oldest first, so the messages come in the order things happened.
const events = [];
for (const type of TYPES) {
  for await (const event of client.events.listAll({ type, since, limit: 200 })) events.push(event);
}
events.sort((a, b) => a.created - b.created);

const counts = {};
for (const event of events) {
  if ((await s.claim(event.id)) !== 'claimed') {
    counts.already = (counts.already ?? 0) + 1;
    continue;
  }
  try {
    const result = await handleEvent(event, { store: s });
    counts[result] = (counts[result] ?? 0) + 1;
  } catch (err) {
    await s.release(event.id);
    console.error(`${event.id}: ${err.message}; run again later`);
    process.exitCode = 1;
    break;
  }
  await s.done(event.id);
}
console.log(`${events.length} moderation event(s) since ${since.toISOString()}: ${JSON.stringify(counts)}`);
