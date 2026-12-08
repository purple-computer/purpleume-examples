// A signed cookie with a user id and a display name, in place of your sign-in.
// The value is "<id>.<name in base64url>.<HMAC>", so a visitor can read it but
// cannot change the id to somebody else's.
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

export const COOKIE = 'session';
export const MAX_AGE = 60 * 60 * 24; // a day, in seconds
export const NAME_MAX = 40;

export interface User {
  id: string;
  name: string;
}

// The cookie key is derived from the API key secret, so the example needs no
// second secret. Use your own session secret in your application.
function mac(secret: string, payload: string): string {
  return createHmac('sha256', secret).update(`sveltekit session\n${payload}`).digest('base64url');
}

/** A checked display name, or null. */
export function cleanName(value: unknown): string | null {
  const name = typeof value === 'string' ? value.trim() : '';
  // eslint-disable-next-line no-control-regex
  if (!name || [...name].length > NAME_MAX || /[\u0000-\u001f\u007f]/.test(name)) return null;
  return name;
}

export function newUser(name: string): User {
  return { id: `user-${randomUUID()}`, name };
}

export function sign(secret: string, user: User): string {
  const payload = `${user.id}.${Buffer.from(user.name).toString('base64url')}`;
  return `${payload}.${mac(secret, payload)}`;
}

/** The user in a cookie value this server signed, or null. */
export function verify(secret: string, value: string | undefined): User | null {
  if (!value) return null;
  const parts = value.split('.');
  if (parts.length !== 3) return null;
  const [id, name64, given] = parts as [string, string, string];
  if (!/^user-[0-9a-f-]{36}$/.test(id)) return null;
  const want = Buffer.from(mac(secret, `${id}.${name64}`));
  const got = Buffer.from(given);
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  const name = cleanName(Buffer.from(name64, 'base64url').toString());
  return name ? { id, name } : null;
}
