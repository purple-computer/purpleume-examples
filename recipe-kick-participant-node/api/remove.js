// POST /api/remove {"room", "identity", "seat"}: the host takes someone out
// of the room.
//
// The seat proves the caller is a host of this room (see api/token.js). Only
// then does the server call the REST API with the API key secret, which the
// page never sees.
import { ApiError, ConnectionError, isValidIdentity } from '@purpleume/server';

import { allow, clientIp, ConfigError, json, readJson } from '../lib/http.js';
import { purpleume } from '../lib/purpleume.js';
import { identityOf, isHost } from '../lib/seat.js';
import { ROOM_RE } from './token.js';

// purpleume:excerpt start
export async function POST(request) {
  if (!allow(`remove:${clientIp(request)}`, 30, 60_000)) return json({ error: 'too many requests, slow down' }, 429);
  const body = await readJson(request);
  const room = typeof body?.room === 'string' ? body.room : '';
  const identity = body?.identity;
  if (!ROOM_RE.test(room) || !isValidIdentity(identity)) return json({ error: 'room and identity are required' }, 400);

  let host;
  try {
    host = identityOf(room, body.seat);
    if (!isHost(host)) return json({ error: 'only a host of this room can remove people' }, 403);
    if (identity === host) return json({ error: 'you cannot remove yourself' }, 400);

    // Disconnects the participant now. Without { ban: true } they could join
    // again with a token they still hold; see the README.
    await purpleume().participants.remove(room, identity);
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      return json({ error: err.message }, 500);
    }
    if (err instanceof ApiError && err.code === 'not_found') return json({ error: 'not in the room' }, 404);
    if (err instanceof ApiError) return json({ error: err.code, requestId: err.requestId }, err.status >= 500 ? 502 : err.status);
    if (err instanceof ConnectionError) return json({ error: 'purpleUMe could not be reached' }, 502);
    throw err;
  }
  // Who removed whom, where and when. Keep this in your database.
  console.log(JSON.stringify({ event: 'participant_removed', room, identity, by: host, at: new Date().toISOString() }));
  return new Response(null, { status: 204 });
}
// purpleume:excerpt end
