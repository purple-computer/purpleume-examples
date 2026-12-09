// The SDK asks for a new token when it reconnects (getToken). It must come
// back as the same participant, so the first answer carries a "seat": the
// identity and an HMAC of it with the room. Only this server can make one.
import { createHmac, timingSafeEqual } from 'node:crypto';

import { accessToken } from './config.js';

function mac(room, identity) {
  accessToken(); // throws a ConfigError when the secret is missing
  return createHmac('sha256', process.env.PURPLEUME_API_SECRET)
    .update(['stripe-metered seat', room, identity].join('\n'))
    .digest('base64url');
}

export function seatFor(room, identity) {
  return `${identity}.${mac(room, identity)}`;
}

/** The identity in a seat made for this room, or null. */
export function identityOf(room, seat) {
  if (typeof seat !== 'string') return null;
  const dot = seat.lastIndexOf('.');
  const identity = seat.slice(0, dot);
  if (dot < 0 || !/^member-[0-9a-f-]{36}$/.test(identity)) return null;
  const given = Buffer.from(seat.slice(dot + 1));
  const want = Buffer.from(mac(room, identity));
  return given.length === want.length && timingSafeEqual(given, want) ? identity : null;
}
