// Starts the server: on Railway or Render from the Dockerfile, on Vercel as a
// Fastify function, and on your computer with `npm run dev`.

import { PurpleumeClient } from '@purpleume/server';

import { buildApp, ConfigError } from './lib/app.js';

let client;
// The REST client with the API key secret. It never leaves this server.
function purpleume() {
  const apiSecret = process.env.PURPLEUME_API_SECRET;
  if (!apiSecret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return (client ??= new PurpleumeClient({ apiSecret }));
}

const app = buildApp({ client: purpleume, passcode: process.env.ADMIN_PASSCODE, logger: true });

if (!process.env.PURPLEUME_API_SECRET) app.log.warn('PURPLEUME_API_SECRET is not set: every route but /healthz answers 500.');
if (!process.env.ADMIN_PASSCODE || process.env.ADMIN_PASSCODE.length < 12) app.log.warn('ADMIN_PASSCODE is not set or shorter than 12 characters: every route but /healthz answers 500.');

await app.listen({ port: Number(process.env.PORT) || 3000, host: '0.0.0.0' });
