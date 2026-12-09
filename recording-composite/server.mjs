// Starts the composite worker with the settings from the environment (.env.example).
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

import { PurpleumeClient } from '@purpleume/server';

import { createHandler, Jobs, namesFromEvents } from './app.mjs';
import { compose } from './compose.mjs';

const env = process.env;
const apiSecret = env.PURPLEUME_API_SECRET ?? '';
if (!env.PURPLEUME_WEBHOOK_SECRET) console.warn('Set PURPLEUME_WEBHOOK_SECRET: webhooks answer 500 until then.');
// The REST client reads display names from GET /v1/events.
const client = apiSecret ? new PurpleumeClient({ apiSecret }) : null;

const jobs = new Jobs({
  recordingsDir: env.RECORDINGS_DIR || fileURLToPath(new URL('recordings/', import.meta.url)),
  names: async (room) => (client ? namesFromEvents(client, room) : {}),
  compose: (o) => compose({ ...o, ffmpeg: env.FFMPEG_PATH || 'ffmpeg', ffprobe: env.FFPROBE_PATH || 'ffprobe', font: env.FONT_FILE || undefined }),
  settleMs: Number(env.SETTLE_SECONDS || 10) * 1000,
});

const handler = createHandler({ jobs, webhookSecret: env.PURPLEUME_WEBHOOK_SECRET ?? '', adminPasscode: env.ADMIN_PASSCODE ?? '' });
const port = Number(env.PORT || 3000);
createServer(handler).listen(port, () => console.log(`Composite worker on http://localhost:${port} (webhooks: /webhooks/purpleume)`));
