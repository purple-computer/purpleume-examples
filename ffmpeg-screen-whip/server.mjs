// Starts the wall server with the settings from the environment (.env.example).
import { createServer } from 'node:http';

import { AccessToken } from '@purpleume/server';

import { createHandler, parseMachineKeys } from './app.mjs';

const env = process.env;
const apiSecret = env.PURPLEUME_API_SECRET ?? '';
if (!apiSecret) console.warn('Set PURPLEUME_API_SECRET: the API answers 500 until then.');

const handler = createHandler({
  // Tokens are signed locally, without a request to purpleUMe.
  signer: apiSecret ? new AccessToken({ apiSecret }) : null,
  room: env.WALL_ROOM || 'screen-wall',
  machines: parseMachineKeys(env.MACHINE_KEYS),
  operatorPasscode: env.OPERATOR_PASSCODE ?? '',
  maxResolution: env.MAX_RESOLUTION || '720p',
  trustProxy: env.TRUST_PROXY === '1',
});

const port = Number(env.PORT || 3000);
const server = createServer(handler).listen(port, () => console.log(`Screen wall: http://localhost:${port}/`));
for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => server.close(() => process.exit(0)));
