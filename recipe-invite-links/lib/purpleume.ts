// The two things this app asks of purpleUMe: tokens, signed locally, and the
// REST API, to remove the guests of a revoked link. Server-side only.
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

/** What the revoke route uses of the REST client; the tests pass a stand-in. */
export type Rest = Pick<PurpleumeClient, 'participants'>;
let client: Rest | undefined;
export function rest(): Rest {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}
export function setRest(c: Rest): void {
  client = c;
}
