// Who is calling: a small signed value the app keeps after /api/join and
// sends as `Authorization: Bearer <session>`. The key is derived from the API
// key secret, so nothing else needs configuring. Replace it with your app's
// own sign-in; what matters is that the routes read the role and the name
// from here, never from the request body.
import { createHmac, timingSafeEqual } from 'node:crypto';

import { apiSecret } from './purpleume.mjs';

const SESSION_SECONDS = 12 * 3600;

const mac = (body) => createHmac('sha256', apiSecret()).update(`live-commerce-flutter session\n${body}`).digest('base64url');

/** "<base64url JSON>.<mac>", with an expiry inside. */
export function signSession(data, now = Date.now()) {
  const body = Buffer.from(JSON.stringify({ ...data, exp: Math.floor(now / 1000) + SESSION_SECONDS })).toString('base64url');
  return `${body}.${mac(body)}`;
}

/** The session in a value, or null when it is missing, forged or expired. */
export function readSession(value, now = Date.now()) {
  const m = typeof value === 'string' ? value.match(/^([\w-]+)\.([\w-]+)$/) : null;
  if (!m) return null;
  const given = Buffer.from(m[2]);
  const want = Buffer.from(mac(m[1]));
  if (given.length !== want.length || !timingSafeEqual(given, want)) return null;
  const data = JSON.parse(Buffer.from(m[1], 'base64url').toString());
  return data.exp * 1000 > now ? data : null;
}
