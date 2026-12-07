// Receives purpleUMe webhook deliveries on POST /webhook.
import { createServer } from 'node:http';

import { PurpleumeClient } from '@purpleume/server';
import { catchUp } from './catch-up.mjs';
import { handleEvent } from './handle-event.mjs';
import { createReceiver } from './receiver.mjs';
import { openSeenEvents } from './seen-events.mjs';

const secret = process.env.PURPLEUME_WEBHOOK_SECRET;
if (!secret) {
  console.error('Set PURPLEUME_WEBHOOK_SECRET in .env (see .env.example).');
  process.exit(1);
}
const port = Number(process.env.PORT || 3000);

const seenEvents = await openSeenEvents(process.env.SEEN_EVENTS_FILE || 'seen-events.jsonl');
const receiver = createReceiver({ secret, seenEvents, handleEvent });

const server = createServer((req, res) => {
  receiver(req, res).catch((err) => {
    console.error(err);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
});

// A tunnel or a reverse proxy on this computer forwards to 127.0.0.1. The
// signature, not the address, decides which requests are trusted.
server.listen(port, '127.0.0.1', () => console.log(`Webhook endpoint: http://localhost:${port}/webhook`));

// With an API key, also pick up what was missed while the receiver was down.
const apiSecret = process.env.PURPLEUME_API_SECRET;
if (apiSecret) {
  catchUp({ client: new PurpleumeClient({ apiSecret }), seenEvents })
    .then((r) => console.log(`Catch-up since ${r.since.toISOString()}: ${r.handled} missed events handled`))
    .catch((err) => console.error('Catch-up failed; run npm run catch-up later:', err.message));
}
