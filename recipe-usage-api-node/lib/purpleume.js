// The API key secret and the REST client. Server-side only: the secret never
// reaches the page.
import { PurpleumeClient, ValidationError } from '@purpleume/server';

import { ConfigError } from './http.js';

let client;
/** The REST API client, made once per instance. */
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

/** The passcode of the usage page. */
export function adminPasscode() {
  const p = process.env.ADMIN_PASSCODE;
  if (!p || p.length < 12) throw new ConfigError('Set ADMIN_PASSCODE to at least 12 characters (see .env.example)');
  return p;
}
