// Everything the token endpoint decides, without Astro in it, so the tests
// can call it directly. src/pages/api/token.ts is the thin HTTP wrapper.
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

import { AccessToken } from '@purpleume/server';

// Room names this site accepts: lowercase letters, digits and dashes.
export const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,39}$/;
// Display names: 1 to 40 characters, no control characters.
export const NAME_MAX = 40;
// Requests per IP address per minute.
export const LIMIT = 10;
// Every room of this site starts with this, so its rooms stand out in the
// dashboard and a token can never name a room of another application.
export const ROOM_PREFIX = 'astro-';
const WINDOW_MS = 60_000;

const hits = new Map<string, { count: number; until: number }>();
/** Counts requests per IP address, in memory: each server instance counts for itself. */
export function allow(ip: string, now = Date.now()): boolean {
  if (hits.size > 10_000) for (const [k, v] of hits) if (v.until <= now) hits.delete(k);
  const h = hits.get(ip);
  if (!h || h.until <= now) {
    hits.set(ip, { count: 1, until: now + WINDOW_MS });
    return true;
  }
  h.count++;
  return h.count <= LIMIT;
}

export type Input = { room: string; name: string; seat: unknown } | { error: string };

/** The checked room and name, or an error message. */
export function parse(body: unknown): Input {
  const b = (body ?? {}) as Record<string, unknown>;
  const room = typeof b.room === 'string' ? b.room.trim().toLowerCase() : '';
  const name = typeof b.name === 'string' ? b.name.trim() : '';
  if (!ROOM_RE.test(room)) return { error: 'room: 3 to 40 lowercase letters, digits or dashes' };
  // eslint-disable-next-line no-control-regex
  if (!name || [...name].length > NAME_MAX || /[\u0000-\u001f\u007f]/.test(name)) {
    return { error: `name: 1 to ${NAME_MAX} characters` };
  }
  return { room, name, seat: b.seat ?? undefined };
}

// The SDK asks for a new token when it reconnects (getToken). It must come
// back as the same participant, so the first answer carries a "seat": the
// identity and an HMAC of it with the room. Only this server can make one.
function seatMac(secret: string, room: string, identity: string): string {
  return createHmac('sha256', secret).update(['astro seat', room, identity].join('\n')).digest('base64url');
}
export function seatFor(secret: string, room: string, identity: string): string {
  return `${identity}.${seatMac(secret, room, identity)}`;
}
/** The identity in a seat made for this room, or null. */
export function identityOf(secret: string, room: string, seat: unknown): string | null {
  if (typeof seat !== 'string') return null;
  const dot = seat.lastIndexOf('.');
  const identity = seat.slice(0, dot);
  if (dot < 0 || !/^guest-[0-9a-f-]{36}$/.test(identity)) return null;
  const given = Buffer.from(seat.slice(dot + 1));
  const want = Buffer.from(seatMac(secret, room, identity));
  return given.length === want.length && timingSafeEqual(given, want) ? identity : null;
}

const signers = new Map<string, AccessToken>();

export type Answer = { status: number; body: { token?: string; seat?: string; error?: string } };

/** What POST /api/token answers for this body, from this IP address. */
export function issue(secret: string | undefined, ip: string, body: unknown): Answer {
  if (!allow(ip)) return { status: 429, body: { error: 'too many requests, slow down' } };
  if (!secret) return { status: 500, body: { error: 'Set PURPLEUME_API_SECRET on the server' } };
  const input = parse(body);
  if ('error' in input) return { status: 400, body: { error: input.error } };

  // Anyone who can open the page gets a token here. In your site, check the
  // session cookie or an invite code, decide whether this visitor may enter
  // this room, and take the identity from your user id.
  const room = `${ROOM_PREFIX}${input.room}`;
  const kept = input.seat === undefined ? null : identityOf(secret, room, input.seat);
  if (input.seat !== undefined && !kept) return { status: 400, body: { error: 'seat: not for this room' } };
  const identity = kept ?? `guest-${randomUUID()}`;

  // Signed here with a key derived from the secret: no request to purpleUMe.
  let signer = signers.get(secret);
  if (!signer) signers.set(secret, (signer = new AccessToken({ apiSecret: secret })));
  const token = signer.mint({
    room,
    identity,
    name: input.name,
    ttl: 600, // seconds to join; people already in the call stay connected
    // Written out: a token without grants allows everything.
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
  });
  return { status: 200, body: { token, seat: seatFor(secret, room, identity) } };
}
