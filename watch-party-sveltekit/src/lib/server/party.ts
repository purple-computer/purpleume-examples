// What POST /api/party and POST /api/token decide, with no SvelteKit in it,
// so the tests can call it directly. The routes in src/routes/api wrap it.
//
// A party is a room name and a video URL, signed into an invite by this
// server. Nothing is stored: whoever holds the invite may join that room only.
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

import type { AccessToken } from '@purpleume/server';

// Requests per IP address per minute.
export const LIMIT = 30;
export const NAME_MAX = 40;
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

/** An HMAC with a key of this app's own, derived from the API key secret. */
function mac(secret: string, ...parts: string[]): string {
  return createHmac('sha256', secret).update(['watch-party-sveltekit', ...parts].join('\n')).digest('base64url');
}

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** The video URL, if it is one a browser may load: https, or http on this computer. */
export function videoUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2000) return null;
  try {
    const url = new URL(value.trim());
    const local = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
    return url.protocol === 'https:' || local ? url.href : null;
  } catch {
    return null;
  }
}

export function inviteFor(secret: string, room: string, video: string): string {
  const body = Buffer.from(JSON.stringify({ r: room, v: video })).toString('base64url');
  return `${body}.${mac(secret, 'invite', body)}`;
}
/** The party of an invite made by this server, or null. */
export function partyOf(secret: string, invite: unknown): { room: string; video: string } | null {
  if (typeof invite !== 'string' || invite.length > 4096) return null;
  const [body, given, extra] = invite.split('.');
  if (!body || !given || extra !== undefined || !same(given, mac(secret, 'invite', body))) return null;
  try {
    const { r, v } = JSON.parse(Buffer.from(body, 'base64url').toString());
    return typeof r === 'string' && typeof v === 'string' ? { room: r, video: v } : null;
  } catch {
    return null;
  }
}

// The SDK asks for a new token when it reconnects (getToken). It must come
// back as the same participant, so the first answer carries a "seat": the
// identity and an HMAC of it with the room. Only this server can make one.
export function seatFor(secret: string, room: string, identity: string): string {
  return `${identity}.${mac(secret, 'seat', room, identity)}`;
}
/** The identity in a seat made for this room, or null. */
export function identityOf(secret: string, room: string, seat: unknown): string | null {
  if (typeof seat !== 'string') return null;
  const dot = seat.lastIndexOf('.');
  const identity = seat.slice(0, dot);
  if (dot < 0 || !/^guest-[0-9a-f-]{36}$/.test(identity)) return null;
  return same(seat.slice(dot + 1), mac(secret, 'seat', room, identity)) ? identity : null;
}

/** The host passcode, a stand-in for your sign-in, compared in constant time. */
export function passcodeOk(secret: string, want: string, given: unknown): boolean {
  return want.length >= 12 && typeof given === 'string' && same(mac(secret, 'pass', given), mac(secret, 'pass', want));
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
/** A display name, or null. */
export function cleanName(value: unknown): string | null {
  const name = typeof value === 'string' ? value.trim() : '';
  return name && [...name].length <= NAME_MAX && !CONTROL.test(name) ? name : null;
}

export type Answer<T> = { status: number; body: T | { error: string } };

/** What POST /api/party answers: a new room and its invite, for a host only. */
export function startParty(secret: string, hostPasscode: string, body: unknown): Answer<{ room: string; invite: string }> {
  const b = (body ?? {}) as Record<string, unknown>;
  // A stand-in for your sign-in: only hosts may start parties.
  if (!passcodeOk(secret, hostPasscode, b.passcode)) return { status: 403, body: { error: 'wrong passcode' } };
  const video = videoUrl(b.video);
  if (!video) return { status: 400, body: { error: 'video: an https:// URL of a video file' } };
  const room = `party-${randomBytes(6).toString('hex')}`;
  return { status: 200, body: { room, invite: inviteFor(secret, room, video) } };
}

// Written out: a token without grants allows everything. `message: true` lets
// every friend send play, pause, seek and reactions.
export const GRANTS = { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true } as const;

export interface Joined {
  token: string;
  identity: string;
  seat: string;
  room: string;
  video: string;
}

/** What POST /api/token answers: a token for the room inside a valid invite. */
export function issue(tokens: AccessToken, secret: string, body: unknown): Answer<Joined> {
  const b = (body ?? {}) as Record<string, unknown>;
  // The invite says which room: a page cannot ask for any other.
  const party = partyOf(secret, b.invite);
  if (!party) return { status: 403, body: { error: 'invite: not a party of this server' } };
  const name = cleanName(b.name);
  if (!name) return { status: 400, body: { error: `name: 1 to ${NAME_MAX} characters` } };
  const kept = b.seat === undefined ? null : identityOf(secret, party.room, b.seat);
  if (b.seat !== undefined && !kept) return { status: 400, body: { error: 'seat: not for this party' } };
  const identity = kept ?? `guest-${randomUUID()}`;
  const token = tokens.mint({
    room: party.room,
    identity,
    name,
    ttl: 600, // seconds to join; people already in the party stay connected
    grants: { ...GRANTS, sources: [...GRANTS.sources] },
    // Cameras are small tiles beside the film: 720p is plenty, and every
    // token of a room must give the same value.
    maxResolution: '720p',
  });
  return { status: 200, body: { token, identity, seat: seatFor(secret, party.room, identity), room: party.room, video: party.video } };
}
