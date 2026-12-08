// POST /api/token {"room", "name", "passcode"?, "seat"?}: a connection token.
//
// With the right TEACHER_PASSCODE the caller becomes a teacher of the room,
// and only a teacher may call /api/mute. The answer carries a seat
// (lib/seat.js) that proves who the caller is in later requests.
import { randomUUID } from 'node:crypto';

import { allow, clientIp, ConfigError, json, readJson, same } from '../lib/http.js';
import { accessToken, teacherPasscode } from '../lib/purpleume.js';
import { identityOf, isTeacher, seatFor } from '../lib/seat.js';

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
  const passcode = typeof body.passcode === 'string' && body.passcode !== '' ? body.passcode : undefined;
  return { room, name, passcode, seat: body.seat ?? undefined };
}

export async function POST(request) {
  const ip = clientIp(request);
  if (!allow(`token:${ip}`, 10, 60_000)) return json({ error: 'too many requests, slow down' }, 429);
  try {
    const input = parse(await readJson(request));
    if (input.error) return json({ error: input.error }, 400);

    let identity;
    if (input.seat !== undefined) {
      // The SDK reconnects (getToken): the same participant, same role.
      identity = identityOf(input.room, input.seat);
      if (!identity) return json({ error: 'seat: not for this room' }, 400);
    } else if (input.passcode !== undefined) {
      // Few tries per IP address, so the passcode cannot be found by trying.
      if (!allow(`passcode:${ip}`, 5, 600_000)) return json({ error: 'too many requests, slow down' }, 429);
      if (!same(input.passcode, teacherPasscode())) return json({ error: 'wrong teacher passcode' }, 401);
      identity = `teacher-${randomUUID()}`;
    } else {
      identity = `student-${randomUUID()}`;
    }
    const role = isTeacher(identity) ? 'teacher' : 'student';

    const token = accessToken().mint({
      room: input.room,
      identity,
      name: input.name,
      metadata: JSON.stringify({ role }),
      ttl: 600, // seconds to join; people already in the call stay connected
      // Written out: a token without grants allows everything.
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
    });
    return json({ token, seat: seatFor(input.room, identity), role });
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      return json({ error: err.message }, 500);
    }
    throw err;
  }
}
