// The API key secret and what is made from it. Server-side only: the secret
// never reaches a page.
import { AccessToken, PurpleumeClient, ValidationError } from '@purpleume/server';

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
/** The REST API client. */
export function purpleume() {
  if (client) return client;
  try {
    return (client = new PurpleumeClient({ apiSecret: apiSecret() }));
  } catch (err) {
    if (err instanceof ValidationError) throw new ConfigError('PURPLEUME_API_SECRET is not an API key secret (pum_sk_...)');
    throw err;
  }
}

/** The passcode of the console. */
export function adminPasscode() {
  const p = process.env.ADMIN_PASSCODE;
  if (!p || p.length < 12) throw new ConfigError('Set ADMIN_PASSCODE to at least 12 characters (see .env.example)');
  return p;
}
