// The token, after the session and the room access were checked. Server-side only.
import { AccessToken } from '@purpleume/server';

import { accessOf, roomById } from './access';
import { ConfigError } from './errors';

let tokens: AccessToken | undefined;
function accessToken(): AccessToken {
  const apiSecret = process.env.PURPLEUME_API_SECRET;
  if (!apiSecret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return (tokens ??= new AccessToken({ apiSecret }));
}

/** The user of an Auth.js session, as the session callback in auth.ts shapes it. */
export type SessionUser = { id?: string | null; email?: string | null; name?: string | null };

export type TokenResult = { status: 200; token: string; publish: boolean } | { status: 401 | 403 | 404; error: string };

// purpleume:excerpt start
// Called by the token route with the result of auth(). Two checks: there is a
// session (401 otherwise), and the room_access row lets this user into this
// room (403 otherwise). The identity is the user's id from Auth.js, so the
// same person has the same identity on every device and every reconnect, and
// the row decides whether they may send camera and microphone.
export function tokenFor(user: SessionUser | undefined, roomId: string): TokenResult {
  if (!user?.id) return { status: 401, error: 'sign in first' };
  const room = roomById(roomId);
  if (!room) return { status: 404, error: 'no such room' };
  const access = accessOf(user.email, room.id);
  if (!access) return { status: 403, error: 'you have no access to this room' };
  const token = accessToken().mint({
    room: `room-${room.id}`,
    identity: `user-${user.id.replace(/[^\w.-]/g, '_')}`.slice(0, 128),
    name: user.name ?? user.email ?? undefined,
    ttl: 600, // seconds to join; the SDK asks again when it reconnects, and the session is checked again
    grants: access.publish ? { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false } : { publish: false, subscribe: true, message: false },
  });
  return { status: 200, token, publish: access.publish };
}
// purpleume:excerpt end
