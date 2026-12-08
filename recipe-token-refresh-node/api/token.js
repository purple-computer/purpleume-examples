// POST /api/token {"room"}: a short-lived connection token for the signed-in
// user. The page calls it to join, again before each token expires, and the
// SDK calls it (through getToken) when it reconnects. One route for all three.
import { cookieOf, decodeSession, json, settings, signerFor } from '../lib/auth.js';

export async function POST(request) {
  const s = settings();
  if (s.error) return json({ error: s.error }, 500);
  // The session is checked on every call, so a user whose session ended (or
  // whom you take out of the room in your database) gets no new token.
  const user = decodeSession(s.apiSecret, cookieOf(request, 'session'));
  if (!user) return json({ error: 'sign in first' }, 401);
  const body = await request.json().catch(() => null);
  const room = typeof body?.room === 'string' ? body.room : '';
  // Which room: only the rooms of this app. Look up membership in your database here.
  if (!s.rooms.includes(room)) return json({ error: 'you may not enter this room' }, 403);

  // Signing is local and cheap: mint a new token on every call, never cache one.
  const token = signerFor(s.apiSecret).mint({
    room,
    identity: user.id,
    name: user.name,
    ttl: s.ttl,
    // Written out: a token without grants allows everything.
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
  });
  const expiresAt = Math.floor(Date.now() / 1000) + s.ttl;
  console.log(`mint ${user.id} ${room} ttl=${s.ttl}`);
  return json({ token, ttl: s.ttl, expiresAt });
}
