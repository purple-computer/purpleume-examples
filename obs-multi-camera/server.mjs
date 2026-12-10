// Starts the production server with the settings from the environment (.env.example).
import { createServer } from 'node:http';

import { AccessToken, PurpleumeClient } from '@purpleume/server';

import { createHandler } from './app.mjs';
import { parseCameras } from './cameras.mjs';

const env = process.env;
const apiSecret = env.PURPLEUME_API_SECRET ?? '';
if (!apiSecret) console.warn('Set PURPLEUME_API_SECRET: the API answers 500 until then.');
const client = apiSecret ? new PurpleumeClient({ apiSecret }) : null;

const handler = createHandler({
  // Tokens are signed locally, without a request to purpleUMe.
  signer: apiSecret ? new AccessToken({ apiSecret }) : null,
  // The program message goes through the REST API.
  sendMessage: (room, message) => client.rooms.sendMessage(room, message),
  room: env.ROOM || 'multi-camera',
  cameras: parseCameras(env.CAMERAS),
  directorPasscode: env.DIRECTOR_PASSCODE ?? '',
  viewerPasscode: env.VIEWER_PASSCODE ?? '',
  maxResolution: env.MAX_RESOLUTION || '720p',
  trustProxy: env.TRUST_PROXY === '1',
});

const port = Number(env.PORT || 3000);
const server = createServer(handler).listen(port, () => console.log(`Viewers: http://localhost:${port}/  Director: http://localhost:${port}/director`));
for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => server.close(() => process.exit(0)));
