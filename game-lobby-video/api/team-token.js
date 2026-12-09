// POST /api/team-token {"code", "seat", "match"}: the voice token of the
// player's team, once the match has started. Audio only: the match needs the
// bandwidth, and maxResolution "audio" makes the room refuse video.
import { accessToken, allow, cleanName, clientIp, json, matchOf, player } from './_lib.js';

export const TEAM_GRANTS = { publish: true, subscribe: true, sources: ['microphone'], message: false };

export async function POST(request) {
  if (!allow(clientIp(request))) return json({ error: 'too many requests, slow down' }, 429);
  const signer = accessToken();
  if (!signer) return json({ error: 'Set PURPLEUME_API_SECRET on the server' }, 500);
  const { body, lobby, identity } = await player(request);
  if (!lobby || !identity) return json({ error: 'code and seat: not a player of this lobby' }, 403);
  const match = matchOf(body?.match);
  if (!match || match.lobby !== lobby) return json({ error: 'match: not a match of this lobby' }, 403);
  const team = match.a.includes(identity) ? 'a' : match.b.includes(identity) ? 'b' : null;
  if (!team) return json({ error: 'you are not in this match' }, 403);

  const room = `${lobby}-${match.id}-${team}`;
  const token = signer.mint({ room, identity, name: cleanName(body?.name) ?? undefined, ttl: 600, grants: TEAM_GRANTS, maxResolution: 'audio' });
  return json({ token, room, team });
}
