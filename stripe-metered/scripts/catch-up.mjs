// npm run catch-up -- [since]: reports participant.left events that the
// webhook missed (the service was down, the endpoint was disabled), from
// GET /v1/events. `since` is an RFC 3339 time; the default is 2 hours ago.
//
// Every event goes to Stripe with its purpleUMe event id as identifier, and
// Stripe refuses an identifier it already has, so events the webhook did
// report are not billed again. Stripe keeps identifiers for at least 24 hours:
// run this for gaps within the last day.
import { pathToFileURL } from 'node:url';

import { reportStay } from '../lib/billing.js';
import { purpleume } from '../lib/config.js';

export async function catchUp(since, report = reportStay, client = purpleume()) {
  const counts = { sent: 0, skipped: 0, refused: 0 };
  for await (const event of client.events.listAll({ type: 'participant.left', since })) {
    const r = await report(event);
    counts[r.status] = (counts[r.status] ?? 0) + 1;
  }
  return counts;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const since = process.argv[2] ?? new Date(Date.now() - 2 * 3600_000).toISOString();
  if (Number.isNaN(Date.parse(since))) {
    console.error('usage: npm run catch-up -- [RFC 3339 time, for example 2026-12-09T08:00:00Z]');
    process.exit(2);
  }
  const counts = await catchUp(since);
  console.log(`since ${since}: ${counts.sent} sent, ${counts.refused} refused by Stripe, ${counts.skipped} skipped`);
}
