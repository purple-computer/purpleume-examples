// Who is asking, without a sign-in: each browser gets a signed cookie with a
// random user id, and keeps it. A ban needs an identity that stays the same
// when the person comes back; in your application that is your user id.
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

import { cookie } from './http.js';
import { apiSecret } from './purpleume.js';

export const COOKIE = 'ban-recipe-user';
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
export const IDENTITY_RE = new RegExp(`^user-${UUID}$`);

function mac(...parts) {
  return createHmac('sha256', apiSecret()).update(parts.join('\n')).digest('base64url');
}
function equal(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * The identity of the browser that sent the request, and the Set-Cookie
 * header to send when it had none (or a forged one).
 */
export function identityFor(request) {
  const value = cookie(request, COOKIE) ?? '';
  const [id, sig] = value.split('.');
  if (id && sig && new RegExp(`^${UUID}$`).test(id) && equal(sig, mac('user', id))) return { identity: `user-${id}` };
  const fresh = randomUUID();
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return {
    identity: `user-${fresh}`,
    setCookie: `${COOKIE}=${fresh}.${mac('user', fresh)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secure}`,
  };
}

/** Proof that this identity joined this room as a host. */
export function hostKeyFor(room, identity) {
  return mac('host', room, identity);
}
export function isHostKey(room, identity, key) {
  return typeof key === 'string' && equal(key, hostKeyFor(room, identity));
}
