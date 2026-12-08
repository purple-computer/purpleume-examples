// Starts the playout server with the settings from the environment (.env.example).
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

import { AccessToken, PurpleumeClient } from '@purpleume/server';

import { createHandler } from './app.mjs';
import { Playouts } from './playout.mjs';

const env = process.env;
const apiSecret = env.PURPLEUME_API_SECRET ?? '';
const hostPasscode = env.HOST_PASSCODE ?? '';
if (!apiSecret || hostPasscode.length < 12) {
  console.warn('Set PURPLEUME_API_SECRET and HOST_PASSCODE (12 characters or more): the API answers 500 until then.');
}
// Tokens are signed locally; the client calls the REST API (messages, remove).
const signer = apiSecret ? new AccessToken({ apiSecret }) : null;
const client = apiSecret ? new PurpleumeClient({ apiSecret }) : null;
const playouts = new Playouts({ signer, client, ffmpeg: env.FFMPEG_PATH || 'ffmpeg', ffprobe: env.FFPROBE_PATH || 'ffprobe' });

const handler = createHandler({
  playouts,
  signer,
  apiSecret,
  hostPasscode,
  viewerPasscode: env.VIEWER_PASSCODE ?? '',
  rooms: (env.ROOMS || 'lobby').split(',').map((s) => s.trim()).filter(Boolean),
  mediaDir: env.MEDIA_DIR || fileURLToPath(new URL('media/', import.meta.url)),
  trustProxy: env.TRUST_PROXY === '1',
});

const port = Number(env.PORT || 3000);
const server = createServer(handler).listen(port, () => console.log(`Host panel: http://localhost:${port}/host  Viewers: http://localhost:${port}/`));

// On a deploy or restart, end the WHIP sessions cleanly (FFmpeg sends DELETE).
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.once(sig, async () => {
    server.close();
    await playouts.stopAll();
    process.exit(0);
  });
}
