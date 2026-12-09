// Helpers of the functions in api/. Vercel does not turn files whose name
// starts with "_" into functions.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

import { PurpleumeClient } from '@purpleume/server';

// Room names this page accepts: lowercase letters, digits and dashes.
export const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,39}$/;
// The prefix of the rooms of this sample, so they stand out in the dashboard.
export const ROOM_PREFIX = 'ended-';
/** The topic your server explains a removal on, just before it removes. */
export const TOPIC = 'end-reason';

export function json(body, status = 200) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

/** Vercel and server.mjs both put the client's address first in X-Forwarded-For. */
export function clientIp(request) {
  return (request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
}

// Requests per IP address per minute, shared by the three functions and
// counted in memory. On Vercel each instance counts for itself, so the limit
// is a brake, not a wall.
export const LIMIT = 20;
const WINDOW_MS = 60_000;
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

// Hosts join with HOST_PASSCODE. Optional: without it nobody is a host.
export function hostPasscode() {
  const passcode = process.env.HOST_PASSCODE ?? '';
  // The page is public, so a short passcode could be guessed.
  return passcode.length >= 12 ? passcode : null;
}
/** Compares digests, so the time taken says nothing about the passcode. */
export function samePasscode(given, want) {
  const digest = (s) => createHash('sha256').update(String(s)).digest();
  return timingSafeEqual(digest(given), digest(want));
}

// The SDK asks for a new token when it reconnects (getToken). It must come
// back as the same participant, so the first answer carries a "seat": the
// identity and an HMAC of it with the room. Only this server can make one, so
// a page cannot take over somebody else's identity, and only a page that
// joined with the passcode holds a host's seat.
function seatMac(room, identity) {
  return createHmac('sha256', process.env.PURPLEUME_API_SECRET)
    .update(['recipe-call-ended-reasons-react seat', room, identity].join('\n'))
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
  if (dot < 0 || !/^(guest|host)-[0-9a-f-]{36}$/.test(identity)) return null;
  const given = Buffer.from(seat.slice(dot + 1));
  const want = Buffer.from(seatMac(room, identity));
  return given.length === want.length && timingSafeEqual(given, want) ? identity : null;
}

let client;
/** The REST client. Tests replace it with setClient. */
export function api() {
  return (client ??= new PurpleumeClient({ apiSecret: process.env.PURPLEUME_API_SECRET }));
}
export function setClient(c) {
  client = c;
}

/** How long to wait between the explanation and the removal. */
export let NOTE_DELAY_MS = 500;
export function setNoteDelay(ms) {
  NOTE_DELAY_MS = ms;
}

/**
 * Checks a host request: the rate limit, the room, and a seat whose identity
 * is a host's in that room. Returns { room, host, body } or { response }.
 */
export async function hostRequest(request) {
  if (!allow(clientIp(request))) return { response: json({ error: 'too many requests, slow down' }, 429) };
  if (!process.env.PURPLEUME_API_SECRET) return { response: json({ error: 'Set PURPLEUME_API_SECRET on the server' }, 500) };
  const body = await request.json().catch(() => null);
  const name = typeof body?.room === 'string' ? body.room.trim().toLowerCase() : '';
  if (!ROOM_RE.test(name)) return { response: json({ error: 'room: 3 to 40 lowercase letters, digits or dashes' }, 400) };
  const room = ROOM_PREFIX + name;
  const host = identityOf(room, body.seat);
  if (!host || !host.startsWith('host-')) return { response: json({ error: 'only a host of this room may do that' }, 403) };
  return { room, host, body };
}

/** Sends the explanation, and waits a moment so it arrives before the end. */
export async function explain(room, text, to) {
  try {
    await api().rooms.sendMessage(room, { topic: TOPIC, payload: JSON.stringify({ text }), ...(to ? { to } : {}) });
  } catch (err) {
    // The person may have messages closed; the removal goes ahead anyway.
    console.warn('end-reason message not sent:', err.code ?? err.message);
  }
  await new Promise((r) => setTimeout(r, NOTE_DELAY_MS));
}
