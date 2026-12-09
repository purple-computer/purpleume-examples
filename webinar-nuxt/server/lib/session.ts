// The visitor's session: a small JSON value in a signed, HttpOnly cookie. The
// key is derived from the API key secret, so nothing else needs configuring.
// Replace it with your own sign-in; what matters is that the token route
// reads who the visitor is from here, never from the request body.
import { createHmac, timingSafeEqual } from 'node:crypto';

import type { Role } from '../../shared/roles';

export const COOKIE = 'webinar';
export const SESSION_SECONDS = 12 * 3600;

export interface Session {
  id: string;
  name: string;
  role: Role;
}

function mac(secret: string, value: string): string {
  return createHmac('sha256', secret).update(`webinar-nuxt session\n${value}`).digest('base64url');
}

/** The cookie's value: "<base64url JSON>.<mac>", with an expiry inside. */
export function sessionValue(secret: string, data: Session, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ ...data, exp: Math.floor(now / 1000) + SESSION_SECONDS })).toString('base64url');
  return `${body}.${mac(secret, body)}`;
}

/** The session in a cookie value, or null when it is missing, forged or expired. */
export function readValue(secret: string, value: string | undefined, now = Date.now()): Session | null {
  const m = value?.match(/^([\w-]+)\.([\w-]+)$/);
  if (!m) return null;
  const given = Buffer.from(m[2]!);
  const want = Buffer.from(mac(secret, m[1]!));
  if (given.length !== want.length || !timingSafeEqual(given, want)) return null;
  const data = JSON.parse(Buffer.from(m[1]!, 'base64url').toString()) as Session & { exp: number };
  if (data.exp * 1000 <= now) return null;
  return { id: data.id, name: data.name, role: data.role };
}
