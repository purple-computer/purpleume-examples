// Which rooms a signed-in user may enter, and the token for one of them.
import { AccessToken } from '@purpleume/server';

import type { User } from './session.ts';

// Room names this app accepts: lowercase letters, digits and dashes.
export const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,39}$/;
// Every room of this example starts with this, so a token can never name a
// room of another application in the same project.
export const ROOM_PREFIX = 'sk-';

/**
 * Whether this user may enter this room. Here every signed-in user may enter
 * every room with a valid name; in your application, look up membership.
 */
export function mayEnter(user: User, room: string): boolean {
  return Boolean(user.id) && ROOM_RE.test(room);
}

export function mintToken(apiSecret: string, user: User, room: string): string {
  // Signed locally, without a request to purpleUMe.
  return new AccessToken({ apiSecret }).mint({
    room: `${ROOM_PREFIX}${room}`,
    identity: user.id,
    name: user.name,
    ttl: 600, // seconds to join; people already in the call stay connected
    // Written out: a token without grants allows everything.
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
  });
}
