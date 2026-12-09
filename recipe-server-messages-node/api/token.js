// POST /api/token {"room", "name", "seat"?}: a connection token for a guest.
//
// Rooms are not created through the API: a room starts when the first person
// joins with a token for its name, and ends when the last one leaves. The
// staff page (staff.html) can then send messages into it.
import { randomUUID } from 'node:crypto';

import { allow, clientIp, ConfigError, json, readJson } from '../lib/http.js';
import { accessToken } from '../lib/purpleume.js';
import { identityOf, seatFor } from '../lib/seat.js';

export const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,63}$/;
export const NAME_MAX = 40;

/** The checked input, or an error message. */
export function parse(body) {
  const room = typeof body?.room === 'string' ? body.room.trim().toLowerCase() : '';
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  if (!ROOM_RE.test(room)) return { error: 'room: 3 to 64 lowercase letters, digits or dashes' };
  // eslint-disable-next-line no-control-regex
  if (!name || [...name].length > NAME_MAX || /[\u0000-\u001f\u007f]/.test(name)) {
    return { error: `name: 1 to ${NAME_MAX} characters` };
  }
  return { room, name, seat: body.seat ?? undefined };
}

export async function POST(request) {
  if (!allow(`token:${clientIp(request)}`, 10, 60_000)) return json({ error: 'too many requests, slow down' }, 429);
  try {
    const input = parse(await readJson(request));
    if (input.error) return json({ error: input.error }, 400);

    // Anyone who can open the page gets a token here. In your application,
    // check who is signed in and whether they may enter this room now.
    let identity = `guest-${randomUUID()}`;
    if (input.seat !== undefined) {
      identity = identityOf(input.room, input.seat);
      if (!identity) return json({ error: 'seat: not for this room' }, 400);
    }
    const token = accessToken().mint({
      room: input.room,
      identity,
      name: input.name,
      ttl: 600, // seconds to join; people already in the call stay connected
      // Written out: a token without grants allows everything. message: false
      // stops the participant from sending messages; receiving them, including
      // the ones this server sends, needs no grant.
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
    });
    return json({ token, seat: seatFor(input.room, identity), identity });
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      return json({ error: err.message }, 500);
    }
    throw err;
  }
}
