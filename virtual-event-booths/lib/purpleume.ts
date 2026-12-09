// What this app asks of purpleUMe: tokens, signed locally, and the REST API.
// Server-side only: the secret never reaches a browser.
import { AccessToken, PurpleumeClient } from '@purpleume/server';

import { ConfigError } from './errors';

function apiSecret(): string {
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
export type Rest = { rooms: Pick<PurpleumeClient['rooms'], 'listAll' | 'sendMessage'> };
let client: Rest | undefined;
export function rest(): Rest {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}
export function setRest(c: Rest): void {
  client = c;
}

/** True for the REST API's not_found: the room is not open. */
export function notFound(err: unknown): boolean {
  return (err as { code?: string } | null)?.code === 'not_found';
}

/** People in each open room of the project, by room name. */
export async function openRooms(): Promise<Map<string, number>> {
  const open = new Map<string, number>();
  for await (const room of rest().rooms.listAll()) open.set(room.name, room.participantCount);
  return open;
}
