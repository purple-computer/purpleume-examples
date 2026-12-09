// POST /api/token {"room", "name", "passcode"?, "seat"?}: a speaker token or
// a viewer token.
//
// The role decides the grants. A viewer's token says publish: false, so
// purpleUMe refuses anything the viewer tries to send, whatever the page
// shows. Grants you leave out are allowed, so the viewer's are written out.
import { randomUUID } from 'node:crypto';

import { allow, clientIp, ConfigError, json, readJson, same } from '../lib/http.js';
import { accessToken, speakerPasscode } from '../lib/purpleume.js';
import { identityOf, isSpeaker, seatFor } from '../lib/seat.js';

export const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,63}$/;
export const NAME_MAX = 40;

/** What each role may do in the room. */
export const GRANTS = {
  speaker: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
  viewer: { publish: false, subscribe: true, message: false },
};
/** Seconds to join. Viewers' are short: on a reconnect, getToken asks again. */
export const TTL = { speaker: 600, viewer: 300 };

/** The checked input, or an error message. */
export function parse(body) {
  const room = typeof body?.room === 'string' ? body.room.trim().toLowerCase() : '';
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  if (!ROOM_RE.test(room)) return { error: 'room: 3 to 64 lowercase letters, digits or dashes' };
  // eslint-disable-next-line no-control-regex
  if (!name || [...name].length > NAME_MAX || /[\u0000-\u001f\u007f]/.test(name)) {
    return { error: `name: 1 to ${NAME_MAX} characters` };
  }
  const passcode = typeof body.passcode === 'string' && body.passcode !== '' ? body.passcode : undefined;
  return { room, name, passcode, seat: body.seat ?? undefined };
}

export async function POST(request) {
  const ip = clientIp(request);
  if (!allow(`token:${ip}`, 10, 60_000)) return json({ error: 'too many requests, slow down' }, 429);
  try {
    const input = parse(await readJson(request));
    if (input.error) return json({ error: input.error }, 400);

    // purpleume:excerpt start
    let identity;
    if (input.seat !== undefined) {
      // The SDK reconnects (getToken): the same participant, same role.
      identity = identityOf(input.room, input.seat);
      if (!identity) return json({ error: 'seat: not for this room' }, 400);
    } else if (input.passcode !== undefined) {
      // Few tries per IP address, so the passcode cannot be found by trying.
      if (!allow(`passcode:${ip}`, 5, 600_000)) return json({ error: 'too many requests, slow down' }, 429);
      if (!same(input.passcode, speakerPasscode())) return json({ error: 'wrong speaker passcode' }, 401);
      identity = `speaker-${randomUUID()}`;
    } else {
      identity = `viewer-${randomUUID()}`;
    }
    const role = isSpeaker(identity) ? 'speaker' : 'viewer';

    const token = accessToken().mint({
      room: input.room,
      identity,
      name: input.name,
      ttl: TTL[role],
      grants: GRANTS[role],
    });
    return json({ token, seat: seatFor(input.room, identity), role });
    // purpleume:excerpt end
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      return json({ error: err.message }, 500);
    }
    throw err;
  }
}
