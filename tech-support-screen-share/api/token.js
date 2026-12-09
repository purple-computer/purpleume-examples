// POST /api/token {"room", "seat", "name"}: a fresh token for someone already
// in a support session, when the SDK reconnects (getToken). The seat brings
// back the same identity, so the same role.
import { allow, clientIp, identityOf, json, nameOf, ROOM_RE } from './_lib.js';
import { mintFor } from './_tokens.js';

export async function POST(request) {
  if (!allow(clientIp(request))) return json({ error: 'too many requests, slow down' }, 429);
  if (!process.env.PURPLEUME_API_SECRET) return json({ error: 'Set PURPLEUME_API_SECRET on the server' }, 500);
  const body = await request.json().catch(() => null);
  const room = typeof body?.room === 'string' && ROOM_RE.test(body.room) ? body.room : null;
  const identity = room ? identityOf(room, body?.seat) : null;
  if (!identity) return json({ error: 'seat: not for this room' }, 400);
  const name = nameOf(body?.name);
  if (!name) return json({ error: 'name: 1 to 40 characters' }, 400);
  return json({ token: mintFor(room, identity, name) });
}
