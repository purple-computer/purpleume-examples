// POST /api/login {"name", "passcode"}: signs in and sets the session cookie.
// Stand-in for your own sign-in: one passcode for everybody.
import { randomBytes } from 'node:crypto';

import { encodeSession, json, same, SESSION_HOURS, settings } from '../lib/auth.js';

export async function POST(request) {
  const s = settings();
  if (s.error) return json({ error: s.error }, 500);
  const body = await request.json().catch(() => null);
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  // eslint-disable-next-line no-control-regex
  if (!name || [...name].length > 40 || /[\u0000-\u001f\u007f]/.test(name)) return json({ error: 'name: 1 to 40 characters' }, 400);
  if (!same(body?.passcode, s.passcode)) return json({ error: 'wrong passcode' }, 401);
  // The identity is made once per sign-in and kept in the session: every
  // refreshed token names the same participant, which getToken requires.
  const user = { id: `user-${randomBytes(6).toString('hex')}`, name, exp: Date.now() + SESSION_HOURS * 3_600_000 };
  const secure = new URL(request.url).protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https';
  const cookie = `session=${encodeSession(s.apiSecret, user)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_HOURS * 3600}${secure ? '; Secure' : ''}`;
  return json({ identity: user.id, name, rooms: s.rooms }, 200, { 'set-cookie': cookie });
}
