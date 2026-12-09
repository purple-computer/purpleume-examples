// The API key secret and what is made from it. Server-side only: the secret
// never reaches the page.
import { AccessToken, PurpleumeClient } from '@purpleume/server';

import { ConfigError } from './http.js';

export function apiSecret() {
  const secret = process.env.PURPLEUME_API_SECRET;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET on the server (see .env.example)');
  return secret;
}

let signer;
/** Signs connection tokens locally, without a request to purpleUMe. */
export function accessToken() {
  return (signer ??= new AccessToken({ apiSecret: apiSecret() }));
}

let client;
/** The REST API: sending messages into a room needs it. */
export function purpleume() {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}

/** The passcode of the staff page, which sends announcements. */
export function staffPasscode() {
  const p = process.env.STAFF_PASSCODE;
  if (!p || p.length < 12) throw new ConfigError('Set STAFF_PASSCODE to at least 12 characters (see .env.example)');
  return p;
}

/** The signing secret of the webhook endpoint (whsec_...). */
export function webhookSecret() {
  const s = process.env.PURPLEUME_WEBHOOK_SECRET;
  if (!s) throw new ConfigError('Set PURPLEUME_WEBHOOK_SECRET on the server (see .env.example)');
  return s;
}
