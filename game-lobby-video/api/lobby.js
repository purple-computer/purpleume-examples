// POST /api/lobby: a new lobby. The answer is the code to share and the host
// key, which only the creator gets. Your matchmaking would create lobbies and
// put players into them; here anyone may open one.
import { randomBytes } from 'node:crypto';

import { allow, clientIp, codeFor, hostKeyFor, json } from './_lib.js';

export async function POST(request) {
  if (!allow(clientIp(request))) return json({ error: 'too many requests, slow down' }, 429);
  if (!process.env.PURPLEUME_API_SECRET) return json({ error: 'Set PURPLEUME_API_SECRET on the server' }, 500);
  const lobby = `lobby-${randomBytes(4).toString('hex')}`;
  return json({ lobby, code: codeFor(lobby), hostKey: hostKeyFor(lobby) });
}
