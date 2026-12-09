// POST /api/token {"code", "name", "seat"?}: a token for the lobby's room,
// with camera, microphone and messages (Ready and character picks).
import { randomUUID } from 'node:crypto';

import { accessToken, allow, cleanName, clientIp, identityOf, isBanned, json, lobbyOf, seatFor } from './_lib.js';

// Written out: a token without grants allows everything.
export const LOBBY_GRANTS = { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true };

export async function POST(request) {
  if (!allow(clientIp(request))) return json({ error: 'too many requests, slow down' }, 429);
  const signer = accessToken();
  if (!signer) return json({ error: 'Set PURPLEUME_API_SECRET on the server' }, 500);

  const body = await request.json().catch(() => null);
  const lobby = lobbyOf(body?.code);
  if (!lobby) return json({ error: 'code: not a lobby of this server' }, 403);
  const name = cleanName(body?.name);
  if (!name) return json({ error: 'name: 1 to 24 characters' }, 400);
  const kept = body?.seat === undefined ? null : identityOf(lobby, body.seat);
  if (body?.seat !== undefined && !kept) return json({ error: 'seat: not for this lobby' }, 400);
  if (kept && isBanned(lobby, kept)) return json({ error: 'you were removed from this lobby' }, 403);
  const identity = kept ?? `player-${randomUUID()}`;

  const token = signer.mint({ room: lobby, identity, name, ttl: 600, grants: LOBBY_GRANTS, maxResolution: '720p' });
  return json({ token, identity, lobby, seat: seatFor(lobby, identity) });
}
