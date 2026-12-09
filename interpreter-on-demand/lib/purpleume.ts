// What this app asks of purpleUMe: tokens, signed locally, and the REST API
// to tell the callers how the request goes and to release the interpreter. Server-side only.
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
export type Rest = Pick<PurpleumeClient, 'participants' | 'rooms'>;
let client: Rest | undefined;
export function rest(): Rest {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}
export function setRest(c: Rest): void {
  client = c;
}

/** True for the REST API's not_found: the room is empty, or that person is not in it. */
export function notFound(err: unknown): boolean {
  return (err as { code?: string }).code === 'not_found';
}
