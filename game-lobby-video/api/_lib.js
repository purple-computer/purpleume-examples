// Helpers of the functions in api/. Vercel does not turn files whose name
// starts with "_" into functions.
import { createHmac, timingSafeEqual } from 'node:crypto';

import { AccessToken, PurpleumeClient } from '@purpleume/server';

export function json(body, status = 200) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

/** Vercel and server.mjs both put the client's address first in X-Forwarded-For. */
export function clientIp(request) {
  return (request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
}

// Requests per IP address per minute, counted in memory. On Vercel each
// instance counts for itself, so the limit is a brake, not a wall.
export const LIMIT = 40;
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

let tokens;
let client;
/** Signs tokens locally; null until PURPLEUME_API_SECRET is set. */
export function accessToken() {
  const apiSecret = process.env.PURPLEUME_API_SECRET;
  return apiSecret ? (tokens ??= new AccessToken({ apiSecret })) : null;
}
/** The REST API (participants, server messages). */
export function rest() {
  return (client ??= new PurpleumeClient({ apiSecret: process.env.PURPLEUME_API_SECRET }));
}
/** For the tests: a fake REST client. */
export function setRest(fake) {
  client = fake;
}

/** An HMAC with a key of this app's own, derived from the API key secret. */
function mac(kind, ...parts) {
  return createHmac('sha256', process.env.PURPLEUME_API_SECRET)
    .update(['game-lobby-video', kind, ...parts].join('\n'))
    .digest('base64url');
}
function same(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

// A lobby code: the lobby's room name, signed. Whoever has it may join the
// lobby; the game server made it, so no page can invent one.
export function codeFor(lobby) {
  return `${lobby}.${mac('lobby', lobby)}`;
}
export function lobbyOf(code) {
  const m = typeof code === 'string' && /^(lobby-[0-9a-f]{8})\.([\w-]{43})$/.exec(code);
  return m && same(m[2], mac('lobby', m[1])) ? m[1] : null;
}
/** The key that makes its holder the lobby's host: start the match, remove players. */
export const hostKeyFor = (lobby) => mac('host', lobby);
export const isHost = (lobby, key) => typeof key === 'string' && same(key, hostKeyFor(lobby));

// The SDK asks for a new token when it reconnects (getToken). It must come
// back as the same player, so the first answer carries a "seat".
export function seatFor(lobby, identity) {
  return `${identity}.${mac('seat', lobby, identity)}`;
}
export function identityOf(lobby, seat) {
  if (typeof seat !== 'string') return null;
  const dot = seat.lastIndexOf('.');
  const identity = seat.slice(0, dot);
  if (dot < 0 || !/^player-[0-9a-f-]{36}$/.test(identity)) return null;
  return same(seat.slice(dot + 1), mac('seat', lobby, identity)) ? identity : null;
}

// The teams of a match, signed by this server: players show it back to get
// their team's voice token, and cannot pick another team.
export function signMatch(match) {
  const body = Buffer.from(JSON.stringify(match)).toString('base64url');
  return `${body}.${mac('match', body)}`;
}
export function matchOf(signed) {
  if (typeof signed !== 'string' || signed.length > 8192) return null;
  const [body, given, extra] = signed.split('.');
  if (!body || !given || extra !== undefined || !same(given, mac('match', body))) return null;
  try {
    return JSON.parse(Buffer.from(body, 'base64url').toString());
  } catch {
    return null;
  }
}

/** Splits players into two teams, taking turns in the order they joined. */
export function splitTeams(identities) {
  return { a: identities.filter((_, i) => i % 2 === 0), b: identities.filter((_, i) => i % 2 === 1) };
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
export function cleanName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  return name && [...name].length <= 24 && !CONTROL.test(name) ? name : null;
}

// Players the host removed, per lobby, in memory. The ban of purpleUMe holds
// until the player's current tokens expire; this list stops /api/token from
// giving them a new one. Keep it in your database: on Vercel each instance
// has its own memory.
const banned = new Set();
export const ban = (lobby, identity) => banned.add(`${lobby} ${identity}`);
export const isBanned = (lobby, identity) => banned.has(`${lobby} ${identity}`);

/** Reads the JSON body, checks the lobby code and the seat: the player making the request. */
export async function player(request) {
  const body = await request.json().catch(() => null);
  const lobby = lobbyOf(body?.code);
  const identity = lobby ? identityOf(lobby, body?.seat) : null;
  return { body, lobby, identity };
}
