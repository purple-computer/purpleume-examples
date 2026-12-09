// Starts the site server with the settings from the environment (.env.example).
import { createServer } from 'node:http';

import { AccessToken } from '@purpleume/server';

import { createHandler, parseCameraIds } from './app.mjs';

const env = process.env;
const apiSecret = env.PURPLEUME_API_SECRET ?? '';
if (!apiSecret) console.warn('Set PURPLEUME_API_SECRET: the API answers 500 until then.');

const handler = createHandler({
  // Tokens are signed locally, without a request to purpleUMe.
  signer: apiSecret ? new AccessToken({ apiSecret }) : null,
  room: env.SITE_ROOM || 'site-main',
  cameras: parseCameraIds(env.CAMERAS),
  gatewayKey: env.GATEWAY_KEY ?? '',
  viewerPasscode: env.VIEWER_PASSCODE ?? '',
  trustProxy: env.TRUST_PROXY === '1',
});

const port = Number(env.PORT || 3000);
const server = createServer(handler).listen(port, () => console.log(`Viewer page: http://localhost:${port}/`));
for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => server.close(() => process.exit(0)));
