// Which rooms a member may enter, and the token for one of them.
import { AccessToken } from '@purpleume/server';

import type { User } from './session.server';

// Room names this app accepts: lowercase letters, digits and dashes.
export const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,39}$/;
// Every room of this example starts with this, so a token can never name a
// room of another application in the same project.
export const ROOM_PREFIX = 'rr-';
export const NAME_MAX = 40;

/** A checked display name, or null. */
export function cleanName(value: unknown): string | null {
  const name = typeof value === 'string' ? value.trim() : '';
  // eslint-disable-next-line no-control-regex
  if (!name || [...name].length > NAME_MAX || /[\u0000-\u001f\u007f]/.test(name)) return null;
  return name;
}

/**
 * Whether this member may enter this room. Here every signed-in member may
 * enter every room with a valid name; in your application, look up membership
 * in your database. Members who may only watch would get publish: false.
 */
export function mayEnter(user: User, roomId: string): boolean {
  return Boolean(user.id) && ROOM_RE.test(roomId);
}

export function mintToken(user: User, roomId: string): string {
  // Signed locally with the API key secret, without a request to purpleUMe.
  return new AccessToken({ apiSecret: process.env.PURPLEUME_API_SECRET ?? '' }).mint({
    room: `${ROOM_PREFIX}${roomId}`,
    identity: user.id,
    name: user.name,
    ttl: 600, // seconds to join; people already in the call stay connected
    // Written out: a token without grants allows everything.
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: false },
  });
}
