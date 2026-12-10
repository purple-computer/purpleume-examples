// Starts the match server with the settings from the environment (.env.example).
import { createServer } from 'node:http';

import { AccessToken } from '@purpleume/server';

import { createHandler } from './app.mjs';
import { parseAngles } from './cameras.mjs';

const env = process.env;
const apiSecret = env.PURPLEUME_API_SECRET ?? '';
if (!apiSecret) console.warn('Set PURPLEUME_API_SECRET: the API answers 500 until then.');
const angles = parseAngles(env.ANGLES);

const handler = createHandler({
  // Tokens are signed locally, without a request to purpleUMe.
  signer: apiSecret ? new AccessToken({ apiSecret }) : null,
  room: env.ROOM || 'match',
  angles,
  soundAngle: env.SOUND_ANGLE || angles[0]?.id,
  eventPasscode: env.EVENT_PASSCODE ?? '',
  maxResolution: env.MAX_RESOLUTION || '720p',
  trustProxy: env.TRUST_PROXY === '1',
});

const port = Number(env.PORT || 3000);
const server = createServer(handler).listen(port, () => console.log(`Viewer page: http://localhost:${port}/`));
for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => server.close(() => process.exit(0)));
