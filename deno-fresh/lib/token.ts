// The token for one session, signed locally with the Node.js server SDK.
import { AccessToken } from '@purpleume/server';

import type { Session } from './session.ts';

let cached: { secret: string; at: AccessToken } | undefined;

/** A token for the room and identity of the session: the request cannot choose either. */
export function tokenFor(apiSecret: string, session: Session): string {
  if (cached?.secret !== apiSecret) cached = { secret: apiSecret, at: new AccessToken({ apiSecret }) };
  return cached.at.mint({
    room: session.room,
    identity: session.identity,
    name: session.name,
    ttl: 600, // seconds to join; people already in the room stay when it expires
    // Written out: anything left out of grants is allowed.
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
  });
}
