// Join links. The link carries a value naming the invite and the room, with
// an expiry, signed with a key only this server has. Nothing has to be looked
// up to know who a link is for; the store is asked only whether it was revoked.
import { createHmac, timingSafeEqual } from 'node:crypto';

import { apiSecret } from './config.js';

// Derived from the API key secret, so no second secret has to be set. A new
// API key makes old links invalid; give the links a key of their own if that
// matters to you.
function mac(body) {
  return createHmac('sha256', apiSecret()).update('email-invites link\n').update(body).digest('base64url');
}

/** The value for the link's fragment: base64url(JSON) + "." + HMAC. */
export function signInvite({ id, room, exp }) {
  const body = Buffer.from(JSON.stringify({ v: 1, id, room, exp })).toString('base64url');
  return `${body}.${mac(body)}`;
}

/** { id, room, exp } of a valid, unexpired value, or { error }. */
export function verifyInvite(value, now = Date.now()) {
  if (typeof value !== 'string' || value.length > 512) return { error: 'not an invite link' };
  const dot = value.indexOf('.');
  if (dot < 1) return { error: 'not an invite link' };
  const body = value.slice(0, dot);
  const given = Buffer.from(value.slice(dot + 1));
  const want = Buffer.from(mac(body));
  if (given.length !== want.length || !timingSafeEqual(given, want)) return { error: 'not an invite link' };
  let claims;
  try {
    claims = JSON.parse(Buffer.from(body, 'base64url').toString());
  } catch {
    return { error: 'not an invite link' };
  }
  if (claims?.v !== 1 || typeof claims.id !== 'string' || typeof claims.room !== 'string') return { error: 'not an invite link' };
  if (!(claims.exp > now / 1000)) return { error: 'this invite has expired' };
  return { id: claims.id, room: claims.room, exp: claims.exp };
}

/** The identity of an invitee in the room: the invite id, never the address. */
export function identityFor(inviteId) {
  return `inv-${inviteId}`;
}

export function inviteIdOf(identity) {
  return typeof identity === 'string' && identity.startsWith('inv-') ? identity.slice(4) : null;
}
