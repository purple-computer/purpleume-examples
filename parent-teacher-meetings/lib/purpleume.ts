// What this app asks of purpleUMe on the server: tokens, signed locally, and
// the REST API. Server-side only.
import { AccessToken, PurpleumeClient } from '@purpleume/server';

import { ConfigError } from './errors';

export function apiSecret(): string {
  const secret = process.env.PURPLEUME_API_SECRET;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return secret;
}

let tokens: AccessToken | undefined;
/** Signs connection tokens locally, without a request to purpleUMe. */
export function accessToken(): AccessToken {
  return (tokens ??= new AccessToken({ apiSecret: apiSecret() }));
}

/** What the routes use of the REST client; the tests pass a stand-in. */
export type Rest = Pick<PurpleumeClient, 'rooms' | 'participants'>;
let client: Rest | undefined;
export function rest(): Rest {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}
export function setRest(c: Rest): void {
  client = c;
}
