// POST /api/report {"code", "seat", "target", "hostKey"?}: a report on a
// player of the lobby. From the host it removes the player and keeps them
// out (ban); from anyone else it is recorded for your review.
import { allow, ban, clientIp, isHost, json, player, rest } from './_lib.js';

export async function POST(request) {
  if (!allow(clientIp(request))) return json({ error: 'too many requests, slow down' }, 429);
  if (!process.env.PURPLEUME_API_SECRET) return json({ error: 'Set PURPLEUME_API_SECRET on the server' }, 500);
  const { body, lobby, identity } = await player(request);
  if (!lobby || !identity) return json({ error: 'code and seat: not a player of this lobby' }, 403);
  const target = body?.target;
  if (typeof target !== 'string' || !/^player-[0-9a-f-]{36}$/.test(target) || target === identity) {
    return json({ error: 'target: another player of this lobby' }, 400);
  }

  if (!isHost(lobby, body?.hostKey)) {
    // Store it where your moderators look: a table, a ticket, a chat channel.
    console.log(JSON.stringify({ report: { lobby, from: identity, target, at: new Date().toISOString() } }));
    return json({ removed: false, reported: true });
  }
  ban(lobby, target);
  try {
    // The ban holds until the target's current tokens expire (10 minutes here);
    // the list above keeps /api/token from giving them another.
    await rest().participants.remove(lobby, target, { ban: true });
  } catch (err) {
    if (err.code === 'not_found') return json({ error: 'that player is not in the lobby' }, 404);
    throw err;
  }
  return json({ removed: true, reported: true });
}
