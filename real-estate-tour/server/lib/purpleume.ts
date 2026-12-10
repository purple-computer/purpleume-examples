// What this app asks of purpleUMe on the server: tokens, signed locally, and
// the REST API to close a tour's room. Server-side only.
import { AccessToken, ApiError, PurpleumeClient } from '@purpleume/server';

import { apiSecret } from './seal.js';

let signer: { secret: string; token: AccessToken } | undefined;
function accessToken(): AccessToken {
  const secret = apiSecret();
  if (signer?.secret !== secret) signer = { secret, token: new AccessToken({ apiSecret: secret }) };
  return signer.token;
}

export type Role = 'agent' | 'buyer';

/**
 * The agent sends the camera and the microphone and taps room labels, sent
 * as messages. Buyers send their microphone only: they talk and ask, and the
 * screen stays on the property. Every token of a room must carry the same
 * maxResolution; 720p suits a phone walking through rooms.
 */
export function tourToken(room: string, role: Role, person: { identity: string; name: string }): string {
  return accessToken().mint({
    room,
    identity: person.identity,
    name: person.name,
    metadata: JSON.stringify({ role }),
    ttl: 600, // seconds to join; the SDK asks for a new one when it reconnects
    grants:
      role === 'agent'
        ? { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true }
        : { publish: true, subscribe: true, sources: ['microphone'], message: false },
    maxResolution: '720p',
  });
}

/** What the server uses of the REST client; the tests pass a stand-in. */
export type Rest = Pick<PurpleumeClient, 'rooms'>;
let client: Rest | undefined;
export function rest(): Rest {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}
export function setRest(c: Rest): void {
  client = c;
}

/** Closes a room: everyone in it is disconnected. A room already over is fine. */
export async function closeRoom(room: string): Promise<void> {
  await rest()
    .rooms.close(room)
    .catch((err) => {
      if (!(err instanceof ApiError && err.code === 'not_found')) throw err;
    });
}
