// What this app asks of purpleUMe on the server: tokens, signed locally, and
// the REST API to close an inspection's room. Server-side only.
import { AccessToken, ApiError, PurpleumeClient } from '@purpleume/server';

import { apiSecret } from './seal.js';

let signer: { secret: string; token: AccessToken } | undefined;
function accessToken(): AccessToken {
  const secret = apiSecret();
  if (signer?.secret !== secret) signer = { secret, token: new AccessToken({ apiSecret: secret }) };
  return signer.token;
}

export type Role = 'adjuster' | 'customer';

/**
 * Both send the camera and the microphone: the customer shows the damage,
 * the adjuster is seen in a small window. Only the adjuster sends messages
 * (the guidance shown on the phone). Every token of a room carries the same
 * maxResolution: the snapshots are frames of the received video, so 1080p
 * (Business plan and above) gives sharper ones than 720p.
 */
export function inspectionToken(room: string, role: Role, person: { identity: string; name: string }): string {
  return accessToken().mint({
    room,
    identity: person.identity,
    name: person.name,
    metadata: JSON.stringify({ role }),
    ttl: 600, // seconds to join; the SDK asks for a new one when it reconnects
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: role === 'adjuster' },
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
