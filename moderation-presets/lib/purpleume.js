// The API key secret and the REST client. Server-side only: the secret never
// reaches the admin page.
import { PurpleumeClient } from '@purpleume/server';

import { ConfigError } from './http.js';

export function apiSecret() {
  const secret = process.env.PURPLEUME_API_SECRET;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET on the server (see .env.example)');
  return secret;
}

let client;
/** The REST API: reading and changing the moderation settings needs it. */
export function purpleume() {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}

/** The passcode of the admin page. */
export function adminPasscode() {
  const p = process.env.ADMIN_PASSCODE;
  if (!p || p.length < 12) throw new ConfigError('Set ADMIN_PASSCODE to at least 12 characters (see .env.example)');
  return p;
}
