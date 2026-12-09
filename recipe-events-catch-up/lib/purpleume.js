// The REST client, made from the API key secret. Server-side only.
import { PurpleumeClient, ValidationError } from '@purpleume/server';

import { ConfigError } from './http.js';

let client;
export function purpleume() {
  if (client) return client;
  const apiSecret = process.env.PURPLEUME_API_SECRET;
  if (!apiSecret) throw new ConfigError('Set PURPLEUME_API_SECRET on the server (see .env.example)');
  try {
    return (client = new PurpleumeClient({ apiSecret }));
  } catch (err) {
    if (err instanceof ValidationError) throw new ConfigError('PURPLEUME_API_SECRET is not an API key secret (pum_sk_...)');
    throw err;
  }
}
