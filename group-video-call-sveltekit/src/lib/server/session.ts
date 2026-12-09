// A stand-in for your sign-in: who the visitor is, in a signed cookie. The
// browser can read nothing from it and change nothing in it. Replace it with
// your auth library's session (Auth.js, Lucia or your own); what matters is
// that the server, not the browser, decides the identity and the room.
import { createHmac, timingSafeEqual } from 'node:crypto';

export const COOKIE = 'group-video-call';
export const SESSION_SECONDS = 12 * 3600;

/** Who entered their name for which meeting. */
export type Attendee = { meeting: string; identity: string; name: string };

// A key of its own for cookies, derived from the API key secret.
function mac(secret: string, value: string): string {
  return createHmac('sha256', secret).update(`${COOKIE} session\n${value}`).digest('base64url');
}

/** The cookie's value: the session as base64url JSON with its expiry, and a MAC. */
export function seal<T extends object>(secret: string, session: T, now = Date.now()): string {
  const data = Buffer.from(JSON.stringify({ ...session, exp: Math.floor(now / 1000) + SESSION_SECONDS })).toString('base64url');
  return `${data}.${mac(secret, data)}`;
}

/** The session in a cookie's value, or null when it is missing, changed or expired. */
export function unseal<T extends object>(secret: string, value: string | undefined, now = Date.now()): T | null {
  const m = value?.match(/^([\w-]+)\.([\w-]+)$/);
  if (!m) return null;
  const given = Buffer.from(m[2]!);
  const want = Buffer.from(mac(secret, m[1]!));
  if (given.length !== want.length || !timingSafeEqual(given, want)) return null;
  const session = JSON.parse(Buffer.from(m[1]!, 'base64url').toString()) as T & { exp: number };
  return session.exp * 1000 > now ? session : null;
}
