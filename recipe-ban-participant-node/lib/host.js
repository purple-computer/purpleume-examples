// The host check of /api/ban, /api/bans and /api/unban: the hostKey that
// /api/token gave this browser's identity for this room.
import { identityFor, isHostKey } from './identity.js';
import { json } from './http.js';
import { ROOM_RE } from '../api/token.js';

/** { room, host } for a host of the room, or { error: Response }. */
export function hostOf(request, body) {
  const room = typeof body?.room === 'string' ? body.room : '';
  if (!ROOM_RE.test(room)) return { error: json({ error: 'room is required' }, 400) };
  const { identity, setCookie } = identityFor(request);
  if (setCookie || !isHostKey(room, identity, body.hostKey)) {
    return { error: json({ error: 'only a host of this room can do this' }, 403) };
  }
  return { room, host: identity };
}
