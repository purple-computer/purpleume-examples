// POST /api/eject {"room", "identity", "ownerProof", "target"}: the owner
// removes someone from the room.
//
// Before, the owner's page called callObject.updateParticipant(sessionId,
// { eject: true }) and Daily's servers checked is_owner in the meeting token.
// Here the page asks your server, which checks the owner's proof and calls
// the REST API with the API key. The browser never holds that power itself.
import { ApiError, PurpleumeClient } from '@purpleume/server';

import { ROOM_RE, allow, clientIp, isOwner, json } from './_lib.js';

let client;
function api() {
  const apiSecret = process.env.PURPLEUME_API_SECRET;
  if (!apiSecret) return null;
  return (client ??= new PurpleumeClient({ apiSecret }));
}

export async function POST(request) {
  if (!allow(clientIp(request))) return json({ error: 'too many requests, slow down' }, 429);
  const rest = api();
  if (!rest) return json({ error: 'Set PURPLEUME_API_SECRET on the server' }, 500);

  const body = await request.json().catch(() => null);
  const { room, identity, ownerProof, target } = body ?? {};
  if (typeof room !== 'string' || !ROOM_RE.test(room) || typeof target !== 'string' || !target) {
    return json({ error: 'room and target are required' }, 400);
  }
  if (!isOwner(room, identity, ownerProof)) return json({ error: 'only the owner may eject' }, 403);
  if (target === identity) return json({ error: 'use Leave to leave' }, 400);

  try {
    // ban: false, as Daily's eject: the person may come back with a new token.
    // Pass { ban: true } to keep them out until their tokens expire.
    await rest.participants.remove(room, target);
  } catch (err) {
    if (err instanceof ApiError && err.code === 'not_found') return json({ error: 'not in the room' }, 404);
    throw err;
  }
  return json({ ok: true });
}
