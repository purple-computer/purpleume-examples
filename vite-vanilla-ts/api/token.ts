// POST /api/token {"room": "...", "name": "...", "seat"?: "..."}: a connection
// token for one room.
//
// On Vercel this file is a function. On your computer and on Render,
// server/index.ts imports it and calls the same POST. It imports nothing from
// this project, so Vercel can bundle it on its own.
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

import { AccessToken } from '@purpleume/server';

// Room names this page accepts: lowercase letters, digits and dashes.
export const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,39}$/;
// Display names: 1 to 40 characters, no control characters.
export const NAME_MAX = 40;
// Requests per IP address per minute.
export const LIMIT = 10;
// Every room of this example starts with this, so its rooms stand out
// in the dashboard and a token can never name a room of another application.
export const ROOM_PREFIX = 'ts-';
const WINDOW_MS = 60_000;

let signer: AccessToken | undefined;
function accessToken(): AccessToken | null {
  const apiSecret = process.env.PURPLEUME_API_SECRET;
  if (!apiSecret) return null;
  // Tokens are signed locally, without a request to purpleUMe.
  return (signer ??= new AccessToken({ apiSecret }));
}

// Counts requests per IP address. Kept in memory: on Vercel each instance
// counts for itself, so the limit is a brake, not a wall.
const hits = new Map<string, { count: number; until: number }>();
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
// identity and an HMAC of it with the room. Only this server can make one, so
// a client cannot take over somebody else's identity.
function seatMac(room: string, identity: string): string {
  return createHmac('sha256', process.env.PURPLEUME_API_SECRET ?? '')
    .update(['vite-vanilla-ts seat', room, identity].join('\n'))
    .digest('base64url');
}
export function seatFor(room: string, identity: string): string {
  return `${identity}.${seatMac(room, identity)}`;
}
/** The identity in a seat made for this room, or null. */
export function identityOf(room: string, seat: unknown): string | null {
  if (typeof seat !== 'string') return null;
  const dot = seat.lastIndexOf('.');
  const identity = seat.slice(0, dot);
  if (dot < 0 || !/^guest-[0-9a-f-]{36}$/.test(identity)) return null;
  const given = Buffer.from(seat.slice(dot + 1));
  const want = Buffer.from(seatMac(room, identity));
  return given.length === want.length && timingSafeEqual(given, want) ? identity : null;
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

export async function POST(request: Request): Promise<Response> {
  // Vercel and server/index.ts both put the client's address first in X-Forwarded-For.
  const ip = (request.headers.get('x-forwarded-for') ?? '').split(',')[0]?.trim() || 'unknown';
  if (!allow(ip)) return json({ error: 'too many requests, slow down' }, 429);

  const tokens = accessToken();
  if (!tokens) {
    console.error('Set PURPLEUME_API_SECRET (see .env.example).');
    return json({ error: 'Set PURPLEUME_API_SECRET on the server' }, 500);
  }

  const input = parse(await request.json().catch(() => null));
  if ('error' in input) return json({ error: input.error }, 400);

  // Anyone who can open the page gets a token here. In your application,
  // check who is signed in, decide whether they may enter this room, and take
  // the identity from your user id.
  const room = `${ROOM_PREFIX}${input.room}`;
  // A fresh identity per join (two people may pick the same name), or the
  // one in the seat when the SDK reconnects.
  const kept = input.seat === undefined ? null : identityOf(room, input.seat);
  if (input.seat !== undefined && !kept) return json({ error: 'seat: not for this room' }, 400);
  const identity = kept ?? `guest-${randomUUID()}`;
  const token = tokens.mint({
    room,
    identity,
    name: input.name,
    ttl: 600, // seconds to join; people already in the call stay connected
    // Written out: a token without grants allows everything.
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: false },
  });
  return json({ token, seat: seatFor(room, identity) });
}
