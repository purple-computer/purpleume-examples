// What this app asks of purpleUMe on the server: tokens, signed locally, and
// the REST API to close a walkaround's room. Server-side only.
import { AccessToken, ApiError, PurpleumeClient } from '@purpleume/server';

import { apiSecret } from './seal.js';

let signer: { secret: string; token: AccessToken } | undefined;
function accessToken(): AccessToken {
  const secret = apiSecret();
  if (signer?.secret !== secret) signer = { secret, token: new AccessToken({ apiSecret: secret }) };
  return signer.token;
}

export type Role = 'sales' | 'buyer';

/**
 * The salesperson sends the camera and the microphone and receives the
 * buyer's requests. The buyer sends the microphone only, so the only video
 * in the room is the car, and sends requests as messages. Every token of a
 * room carries the same maxResolution: 720p, or 1080p on the Business plan
 * and above when buyers want to read the paint and the tire sidewalls.
 */
export function walkaroundToken(room: string, role: Role, person: { identity: string; name: string }): string {
  return accessToken().mint({
    room,
    identity: person.identity,
    name: person.name,
    metadata: JSON.stringify({ role }),
    ttl: 600, // seconds to join; the SDK asks for a new one when it reconnects
    grants:
      role === 'sales'
        ? { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false }
        : { publish: true, subscribe: true, sources: ['microphone'], message: true },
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
