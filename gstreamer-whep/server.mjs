// Starts the token server with the settings from the environment (.env.example).
import { createServer } from 'node:http';

import { AccessToken } from '@purpleume/server';

import { createHandler, parseScreenKeys } from './app.mjs';

const env = process.env;
const apiSecret = env.PURPLEUME_API_SECRET ?? '';
if (!apiSecret) console.warn('Set PURPLEUME_API_SECRET: the API answers 500 until then.');

const handler = createHandler({
  // Tokens are signed locally, without a request to purpleUMe.
  signer: apiSecret ? new AccessToken({ apiSecret }) : null,
  room: env.ROOM || 'lobby-signage',
  stage: env.STAGE_IDENTITY || 'stage',
  screens: parseScreenKeys(env.SCREEN_KEYS),
  cameraPasscode: env.CAMERA_PASSCODE ?? '',
  trustProxy: env.TRUST_PROXY === '1',
});

const port = Number(env.PORT || 3000);
const server = createServer(handler).listen(port, () => console.log(`Camera page: http://localhost:${port}/`));
for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => server.close(() => process.exit(0)));
