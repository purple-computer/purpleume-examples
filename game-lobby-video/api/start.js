// POST /api/start {"code", "seat", "hostKey"}: the host starts the match.
// The server asks purpleUMe who is in the lobby, splits them into two teams,
// signs the result and posts it into the lobby as a message from the server.
import { randomBytes } from 'node:crypto';

import { allow, clientIp, isHost, json, player, rest, signMatch, splitTeams } from './_lib.js';

export const MATCH_TOPIC = 'match';

export async function POST(request) {
  if (!allow(clientIp(request))) return json({ error: 'too many requests, slow down' }, 429);
  if (!process.env.PURPLEUME_API_SECRET) return json({ error: 'Set PURPLEUME_API_SECRET on the server' }, 500);
  const { body, lobby, identity } = await player(request);
  if (!lobby || !identity || !isHost(lobby, body?.hostKey)) return json({ error: 'only the host starts the match' }, 403);

  // Who is really in the lobby, earliest join first: the server's word, not the page's.
  const players = [];
  for await (const p of rest().participants.listAll(lobby)) {
    if (p.identity.startsWith('player-')) players.push(p.identity);
  }
  if (players.length < 2) return json({ error: 'a match needs two players or more' }, 409);

  const match = { lobby, id: randomBytes(3).toString('hex'), ...splitTeams(players) };
  const signed = signMatch(match);
  // Everyone in the lobby receives it without a sender, so no player can fake it.
  await rest().rooms.sendMessage(lobby, { topic: MATCH_TOPIC, payload: JSON.stringify({ match: signed }) });
  return json({ match: signed });
}
