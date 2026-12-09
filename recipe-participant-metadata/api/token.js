// POST /api/token {"room", "name", "title"?, "role", "passcode"?, "seat"?}
//
// The server decides who a participant is, and writes it into the token:
//   identity  "<role>:<user id>", such as host:u_3k9x2m7q4w. Every client in
//             the room sees it, so the page reads the role from it.
//   name      the display name.
//   metadata  JSON with more to show: here a short title ("Sales lead").
// and gives grants that follow the role. Nothing the client sends becomes an
// identity or a grant without this check.
//
// On Vercel this file is a function. On your computer and on Railway,
// server.mjs imports it and calls the same POST.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

import { AccessToken } from '@purpleume/server';

export const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,39}$/;
export const ROOM_PREFIX = 'meta-'; // so the rooms of this sample stand out in the dashboard
export const NAME_MAX = 40;
export const TITLE_MAX = 40;
export const LIMIT = 10; // requests per IP address per minute
const WINDOW_MS = 60_000;

// purpleume:excerpt start
// What each role may do. Anything left out of grants is allowed, so every
// field is written out.
export const GRANTS = {
  host: { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: true },
  guest: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
  viewer: { publish: false, subscribe: true, sources: [], message: false },
};

/** The identity your server writes: the role, a colon, your user id. */
export function buildIdentity(role, userId) {
  // Identities allow A-Z a-z 0-9 _ . : @ - and up to 128 characters.
  return `${role}:${userId}`;
}

export function mintFor(signer, { room, role, userId, name, title }) {
  return signer.mint({
    room,
    identity: buildIdentity(role, userId),
    name, // shown to the others as participant.name
    // participant.metadata on every client, and in webhooks. Keep personal
    // data out of it: everyone in the room receives it.
    metadata: JSON.stringify({ title }),
    grants: GRANTS[role],
    ttl: 600, // seconds to join; people already in the call stay connected
  });
}
// purpleume:excerpt end

let tokens;
function accessToken() {
  const apiSecret = process.env.PURPLEUME_API_SECRET;
  if (!apiSecret) return null;
  // Tokens are signed locally, without a request to purpleUMe.
  return (tokens ??= new AccessToken({ apiSecret }));
}

// Counts requests per key. Kept in memory: on Vercel each instance counts
// for itself, so the limit is a brake, not a wall.
const hits = new Map();
export function allow(key, now = Date.now()) {
  if (hits.size > 10_000) for (const [k, v] of hits) if (v.until <= now) hits.delete(k);
  const h = hits.get(key);
  if (!h || h.until <= now) {
    hits.set(key, { count: 1, until: now + WINDOW_MS });
    return true;
  }
  h.count++;
  return h.count <= LIMIT;
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
const text = (v, max) => {
  const s = typeof v === 'string' ? v.trim() : '';
  return s && [...s].length <= max && !CONTROL.test(s) ? s : null;
};

/** The checked input, or an error message. */
export function parse(body) {
  const room = typeof body?.room === 'string' ? body.room.trim().toLowerCase() : '';
  if (!ROOM_RE.test(room)) return { error: 'room: 3 to 40 lowercase letters, digits or dashes' };
  const name = text(body?.name, NAME_MAX);
  if (!name) return { error: `name: 1 to ${NAME_MAX} characters` };
  const title = body?.title === undefined || body?.title === '' ? '' : text(body.title, TITLE_MAX);
  if (title === null) return { error: `title: at most ${TITLE_MAX} characters` };
  const role = body?.role;
  if (!Object.hasOwn(GRANTS, role)) return { error: 'role: host, guest or viewer' };
  return { room: ROOM_PREFIX + room, name, title, role, passcode: body.passcode, seat: body.seat ?? undefined };
}

// The SDK asks for a new token when it reconnects (getToken). It must come
// back as the same participant with the same role, so the first answer
// carries a "seat": the identity and an HMAC of it with the room. Only this
// server can make one, so a client cannot take another identity or role.
const IDENTITY_RE = /^(host|guest|viewer):u_[0-9a-z]{12}$/;
function seatMac(room, identity) {
  return createHmac('sha256', process.env.PURPLEUME_API_SECRET)
    .update(['recipe-participant-metadata seat', room, identity].join('\n'))
    .digest('base64url');
}
export function seatFor(room, identity) {
  return `${identity}.${seatMac(room, identity)}`;
}
/** The identity in a seat made for this room, or null. */
export function identityOf(room, seat) {
  if (typeof seat !== 'string' || !process.env.PURPLEUME_API_SECRET) return null;
  const dot = seat.lastIndexOf('.');
  const identity = seat.slice(0, dot);
  if (dot < 0 || !IDENTITY_RE.test(identity)) return null;
  const given = Buffer.from(seat.slice(dot + 1));
  const want = Buffer.from(seatMac(room, identity));
  return given.length === want.length && timingSafeEqual(given, want) ? identity : null;
}

/** A new user id. In your application, this is the signed-in user's id. */
export function newUserId() {
  const alphabet = '0123456789abcdefghijklmnopqrstuvwxyz';
  return 'u_' + [...randomBytes(12)].map((b) => alphabet[b % 36]).join('');
}

function samePasscode(given, want) {
  const a = Buffer.from(String(given ?? ''));
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function json(body, status = 200) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

export async function POST(request) {
  // Vercel and server.mjs both put the client's address first in X-Forwarded-For.
  const ip = (request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
  if (!allow(ip)) return json({ error: 'too many requests, slow down' }, 429);

  const signer = accessToken();
  if (!signer) {
    console.error('Set PURPLEUME_API_SECRET (see .env.example).');
    return json({ error: 'Set PURPLEUME_API_SECRET on the server' }, 500);
  }
  const input = parse(await request.json().catch(() => null));
  if (input.error) return json({ error: input.error }, 400);

  let role = input.role;
  let userId;
  if (input.seat !== undefined) {
    // A reconnect: the same identity, and so the same role, as before.
    const kept = identityOf(input.room, input.seat);
    if (!kept) return json({ error: 'seat: not for this room' }, 400);
    [role, userId] = kept.split(':');
  } else {
    // The role is decided here, never taken from the page as it is. In your
    // application, read it from the signed-in user's record. Here a host
    // proves it with HOST_PASSCODE.
    if (role === 'host') {
      const want = process.env.HOST_PASSCODE;
      if (!want || want.length < 12) return json({ error: 'Set HOST_PASSCODE to at least 12 characters on the server' }, 500);
      if (!samePasscode(input.passcode, want)) return json({ error: 'host passcode required' }, 403);
    }
    userId = newUserId();
  }
  const token = mintFor(signer, { room: input.room, role, userId, name: input.name, title: input.title });
  const identity = buildIdentity(role, userId);
  return json({ token, identity, seat: seatFor(input.room, identity) });
}
