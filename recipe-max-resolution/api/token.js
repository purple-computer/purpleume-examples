// POST /api/token {"room", "name", "seat"?}: a connection token whose
// maxResolution comes from the room's type.
//
// The first participant who opens the room fixes its resolution, and a token
// with another value is refused while the room is open. That is why the value
// is looked up from the room and never read from the request.
import { randomUUID } from 'node:crypto';

import { allow, clientIp, ConfigError, json, readJson } from '../lib/http.js';
import { accessToken } from '../lib/purpleume.js';
import { resolutionFor, ROOMS } from '../lib/rooms.js';
import { identityOf, seatFor } from '../lib/seat.js';

export const NAME_MAX = 40;

/** The checked input, or an error message. */
export function parse(body) {
  const room = typeof body?.room === 'string' ? body.room : '';
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  if (!Object.hasOwn(ROOMS, room)) return { error: 'room: not one of the rooms', status: 404 };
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
    if (input.error) return json({ error: input.error }, input.status ?? 400);

    // Anyone who can open the page gets a token here. In your application,
    // check who is signed in and whether they may enter this room.
    let identity = `guest-${randomUUID()}`;
    if (input.seat !== undefined) {
      identity = identityOf(input.room, input.seat);
      if (!identity) return json({ error: 'seat: not for this room' }, 400);
    }

    // purpleume:excerpt start
    // audio, 720p or 1080p: from the room record, the same for every token.
    const maxResolution = resolutionFor(input.room);
    const audioOnly = maxResolution === 'audio';
    const token = accessToken().mint({
      room: input.room,
      identity,
      name: input.name,
      ttl: 600, // seconds to join; people already in the call stay connected
      maxResolution,
      // Written out: a token without grants allows everything. In an audio
      // room the token lists the microphone alone.
      grants: {
        publish: true,
        subscribe: true,
        sources: audioOnly ? ['microphone'] : ['camera', 'microphone'],
        message: false,
      },
    });
    return json({ token, seat: seatFor(input.room, identity), maxResolution });
    // purpleume:excerpt end
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      return json({ error: err.message }, 500);
    }
    throw err;
  }
}
