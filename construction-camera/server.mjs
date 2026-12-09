// Starts the site server with the settings from the environment (.env.example).
import { createServer } from 'node:http';

import { AccessToken } from '@purpleume/server';

import { createHandler } from './app.mjs';

const env = process.env;
const apiSecret = env.PURPLEUME_API_SECRET ?? '';
if (!apiSecret) console.warn('Set PURPLEUME_API_SECRET: the API answers 500 until then.');
if (!env.PURPLEUME_WEBHOOK_SECRET) console.warn('Set PURPLEUME_WEBHOOK_SECRET for the inspection log (webhooks answer 500 until then).');

const handler = createHandler({
  // Tokens are signed locally, without a request to purpleUMe.
  signer: apiSecret ? new AccessToken({ apiSecret }) : null,
  apiSecret,
  webhookSecret: env.PURPLEUME_WEBHOOK_SECRET ?? '',
  room: env.SITE_ROOM || 'site-riverside',
  cameras: (env.CAMERAS || 'crane-north,gate').split(',').map((s) => s.trim()).filter(Boolean),
  gatewayKey: env.GATEWAY_KEY ?? '',
  passcodes: { inspector: env.INSPECTOR_PASSCODE ?? '', lead: env.LEAD_PASSCODE ?? '', client: env.CLIENT_PASSCODE ?? '' },
  trustProxy: env.TRUST_PROXY === '1',
});

const port = Number(env.PORT || 3000);
const server = createServer(handler).listen(port, () => console.log(`Inspection page: http://localhost:${port}/`));
for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => server.close(() => process.exit(0)));
