// POST /api/token {"room", "name", "passcode"?, "voiceOnly"?, "seat"?}: a
// connection token whose sources grant depends on the role.
//
// The role decides what the participant may publish, and purpleUMe refuses
// any other source, whatever the page shows. A grant you leave out allows
// everything, so every role's list is written out.
import { randomUUID } from 'node:crypto';

import { allow, clientIp, ConfigError, json, readJson, same } from '../lib/http.js';
import { accessToken, teacherPasscode } from '../lib/purpleume.js';
import { identityOf, roleOf, seatFor } from '../lib/seat.js';

export const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,63}$/;
export const NAME_MAX = 40;

// purpleume:excerpt start
/** What each role may publish: the sources grant of its token. */
export const SOURCES = {
  teacher: ['camera', 'microphone', 'screen'],
  student: ['camera', 'microphone'],
  voice: ['microphone'], // joins by voice, for example from a phone on a weak link
};

/** The token of one participant: the role's sources and nothing else. */
export function mintFor(room, identity, name) {
  const role = roleOf(identity);
  return accessToken().mint({
    room,
    identity,
    name,
    metadata: JSON.stringify({ role }),
    ttl: 600, // seconds to join; people already in the call stay connected
    grants: { publish: true, subscribe: true, sources: SOURCES[role], message: false },
  });
}
// purpleume:excerpt end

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
  return { room, name, passcode, voiceOnly: body.voiceOnly === true, seat: body.seat ?? undefined };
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
      // Anyone may ask for less: a student who joins by voice only.
      identity = `${input.voiceOnly ? 'voice' : 'student'}-${randomUUID()}`;
    }
    const role = roleOf(identity);
    // Who got which sources: what support needs to answer "why could I not share?".
    console.log(JSON.stringify({ event: 'token', room: input.room, identity, role, sources: SOURCES[role] }));
    return json({ token: mintFor(input.room, identity, input.name), seat: seatFor(input.room, identity), role });
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      return json({ error: err.message }, 500);
    }
    throw err;
  }
}
