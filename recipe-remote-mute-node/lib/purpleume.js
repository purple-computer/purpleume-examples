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
/** The REST API: muting participants needs it. */
export function purpleume() {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}

/** The passcode that makes someone the teacher of the room they join. */
export function teacherPasscode() {
  const p = process.env.TEACHER_PASSCODE;
  if (!p || p.length < 12) throw new ConfigError('Set TEACHER_PASSCODE to at least 12 characters (see .env.example)');
  return p;
}
