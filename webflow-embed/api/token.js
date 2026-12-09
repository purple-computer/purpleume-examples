// POST /api/token {"room", "name", "passcode"}: a connection token for the
// room in the embed snippet, for pages of your own site only.
//
// On Vercel this file is a function. On your computer and on Render,
// server.mjs imports it and calls the same OPTIONS and POST.
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

import { AccessToken } from '@purpleume/server';

// Room names the snippet may use: lowercase letters, digits and dashes.
export const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,39}$/;
export const NAME_MAX = 40;
// Requests per IP address per minute.
export const LIMIT = 10;
const WINDOW_MS = 60_000;

function settings() {
  const apiSecret = process.env.PURPLEUME_API_SECRET ?? '';
  const passcode = process.env.ROOM_PASSCODE ?? '';
  const origins = (process.env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  return { apiSecret, passcode, origins, ready: Boolean(apiSecret) && passcode.length >= 12 };
}

let signer;
let signerSecret;
function accessToken(apiSecret) {
  // Tokens are signed locally, without a request to purpleUMe.
  if (signerSecret !== apiSecret) {
    signer = new AccessToken({ apiSecret });
    signerSecret = apiSecret;
  }
  return signer;
}

/**
 * The origin to echo in Access-Control-Allow-Origin, or null. A page on the
 * token host itself (room.html, the iframe version) is always allowed.
 */
export function allowedOrigin(request, origins = settings().origins) {
  const origin = request.headers.get('origin');
  if (!origin) return null;
  if (origins.includes(origin)) return origin;
  const host = request.headers.get('host');
  try {
    if (host && new URL(origin).host === host) return origin;
  } catch {
    return null;
  }
  return null;
}

function corsHeaders(origin) {
  return origin
    ? {
        'access-control-allow-origin': origin,
        'access-control-allow-methods': 'POST, OPTIONS',
        'access-control-allow-headers': 'content-type',
        'access-control-max-age': '600',
        vary: 'Origin',
      }
    : { vary: 'Origin' };
}

function json(body, status, origin) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store', ...corsHeaders(origin) } });
}

// Counts requests per IP address, in memory: on Vercel each instance counts
// for itself, so the limit is a brake, not a wall.
const hits = new Map();
export function allow(ip, now = Date.now()) {
  if (hits.size > 10_000) for (const [k, v] of hits) if (v.until <= now) hits.delete(k);
  const h = hits.get(ip);
  if (!h || h.until <= now) {
    hits.set(ip, { count: 1, until: now + WINDOW_MS });
    return true;
  }
  h.count++;
  return h.count <= LIMIT;
}

/** Compares in constant time; hashing first makes both sides the same length. */
export function samePasscode(given, want) {
  if (typeof given !== 'string' || !want) return false;
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(want).digest();
  return timingSafeEqual(a, b);
}

/** The checked room and name, or an error message. */
export function parse(body) {
  const room = typeof body?.room === 'string' ? body.room.trim().toLowerCase() : '';
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  if (!ROOM_RE.test(room)) return { error: 'room: 3 to 40 lowercase letters, digits or dashes' };
  // eslint-disable-next-line no-control-regex
  if (!name || [...name].length > NAME_MAX || /[\u0000-\u001f\u007f]/.test(name)) {
    return { error: `name: 1 to ${NAME_MAX} characters` };
  }
  return { room, name, passcode: body.passcode, seat: body.seat ?? undefined };
}

// When the SDK reconnects it asks for a new token (getToken), and must come
// back as the same participant. The first answer carries a "seat": the
// identity with an HMAC of it and the room, which only this server can make.
function seatMac(apiSecret, room, identity) {
  return createHmac('sha256', apiSecret).update(['webflow-embed seat', room, identity].join('\n')).digest('base64url');
}
export function seatFor(room, identity, apiSecret = settings().apiSecret) {
  return `${identity}.${seatMac(apiSecret, room, identity)}`;
}
/** The identity in a seat made for this room, or null. */
export function identityOf(room, seat, apiSecret = settings().apiSecret) {
  if (typeof seat !== 'string') return null;
  const dot = seat.lastIndexOf('.');
  const identity = seat.slice(0, dot);
  if (dot < 0 || !/^guest-[0-9a-f-]{36}$/.test(identity)) return null;
  const given = Buffer.from(seat.slice(dot + 1));
  const want = Buffer.from(seatMac(apiSecret, room, identity));
  return given.length === want.length && timingSafeEqual(given, want) ? identity : null;
}

// The browser asks first (preflight) because the request is JSON from
// another origin. Only the origins of your site get the CORS headers.
export function OPTIONS(request) {
  const origin = allowedOrigin(request);
  if (!origin) return new Response(null, { status: 403, headers: { vary: 'Origin' } });
  return new Response(null, { status: 204, headers: corsHeaders(origin) });
}

export async function POST(request) {
  const { apiSecret, passcode, ready } = settings();
  // A page on another site gets no CORS headers, so its browser cannot read
  // the answer either way; refusing here also stops scripts that fake no Origin.
  const origin = allowedOrigin(request);
  if (!origin) return json({ error: 'origin not allowed' }, 403, null);

  const ip = (request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
  if (!allow(ip)) return json({ error: 'too many requests, slow down' }, 429, origin);

  if (!ready) {
    console.error('Set PURPLEUME_API_SECRET and ROOM_PASSCODE (12 characters or more), see .env.example.');
    return json({ error: 'Set PURPLEUME_API_SECRET and ROOM_PASSCODE on the server' }, 500, origin);
  }

  const input = parse(await request.json().catch(() => null));
  if (input.error) return json({ error: input.error }, 400, origin);

  // A reconnect brings its seat instead of the passcode: the visitor typed it
  // once, and the page does not keep it.
  const kept = input.seat === undefined ? null : identityOf(input.room, input.seat, apiSecret);
  if (input.seat !== undefined && !kept) return json({ error: 'seat: not for this room' }, 400, origin);
  // The access rule of this example. Replace it with your member check (a
  // signed link from your membership system, checked here).
  if (!kept && !samePasscode(input.passcode, passcode)) return json({ error: 'wrong passcode' }, 401, origin);

  // The server picks the identity: two visitors may type the same name.
  const identity = kept ?? `guest-${randomUUID()}`;
  const token = accessToken(apiSecret).mint({
    room: input.room,
    identity,
    name: input.name,
    ttl: 600, // seconds to join; people already in the call stay connected
    // Written out: a token without grants allows everything.
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
  });
  return json({ token, seat: seatFor(input.room, identity, apiSecret) }, 200, origin);
}
