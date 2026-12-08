// A "seat" is an identity with an HMAC of it and the room. Only this server
// can make one, so the page can prove which participant it is when the SDK
// reconnects, and keep its role, without a database.
import { createHmac, timingSafeEqual } from 'node:crypto';

import { apiSecret } from './purpleume.js';

// Identities this server makes: speaker-<uuid> or viewer-<uuid>.
export const IDENTITY_RE = /^(speaker|viewer)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function mac(room, identity) {
  return createHmac('sha256', apiSecret()).update(['viewer-token seat', room, identity].join('\n')).digest('base64url');
}

export function seatFor(room, identity) {
  return `${identity}.${mac(room, identity)}`;
}

/** The identity in a seat made for this room, or null. */
export function identityOf(room, seat) {
  if (typeof seat !== 'string') return null;
  const dot = seat.lastIndexOf('.');
  if (dot < 0) return null;
  const identity = seat.slice(0, dot);
  if (!IDENTITY_RE.test(identity)) return null;
  const given = Buffer.from(seat.slice(dot + 1));
  const want = Buffer.from(mac(room, identity));
  return given.length === want.length && timingSafeEqual(given, want) ? identity : null;
}

export const isSpeaker = (identity) => typeof identity === 'string' && identity.startsWith('speaker-');
