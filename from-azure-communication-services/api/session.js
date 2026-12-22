// POST /api/session {"name"}: the stand-in for your sign-in. It lets anyone in
// under any name, so replace it with your own sign-in before you go live.
import { NAME_MAX, allow, clientIp, json, newUserId, sessionCookie, userOf } from './_lib.js';

export async function POST(request) {
  if (!allow(clientIp(request))) return json({ error: 'too many requests, slow down' }, 429);
  if (!process.env.PURPLEUME_API_SECRET) return json({ error: 'Set PURPLEUME_API_SECRET on the server' }, 500);

  const body = await request.json().catch(() => null);
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  // eslint-disable-next-line no-control-regex
  if (!name || [...name].length > NAME_MAX || /[\u0000-\u001f\u007f]/.test(name)) {
    return json({ error: `name: 1 to ${NAME_MAX} characters` }, 400);
  }
  // The id stays the same while the cookie lives.
  const user = { id: userOf(request)?.id ?? newUserId(), name };
  const secure = new URL(request.url).protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https';
  return json(user, 200, { 'set-cookie': sessionCookie(user, secure) });
}
