// What POST /api/lesson and POST /api/token decide, with no SvelteKit in it,
// so the tests can call it directly. The +server.ts files in src/routes/api are around it.
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

import type { AccessToken } from '@purpleume/server';

export type Role = 'tutor' | 'student';
export type Answer = { status: number; body: Record<string, unknown> };

/** How long the links work: the length of a lesson, with some margin. */
export const LINK_SECONDS = 3 * 3600;
// Written out: a token without grants allows everything. Both sides draw on
// the board, so both may send messages.
export const GRANTS = { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true } as const;

// Requests per IP address per minute, counted in memory. On Vercel each
// instance counts for itself, so the limit is a brake, not a wall.
export const LIMIT = 30;
const WINDOW_MS = 60_000;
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

/** An HMAC with a key of this app's own, derived from the API key secret. */
function mac(secret: string, kind: string, ...parts: string[]): string {
  return createHmac('sha256', secret).update(['tutoring-whiteboard', kind, ...parts].join('\n')).digest('base64url');
}

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

// A lesson link: the room, the role and when it stops working, signed by this
// server. The tutor's link and the student's link differ only in the role.
export function linkFor(secret: string, room: string, role: Role, until: number): string {
  const body = `${room}.${role}.${until}`;
  return `${body}.${mac(secret, 'link', body)}`;
}

/** The lesson of a link made by this server and not expired, or null. */
export function lessonOf(secret: string, link: unknown, now = Date.now()): { room: string; role: Role } | null {
  const m = typeof link === 'string' ? /^(lesson-[0-9a-f]{12})\.(tutor|student)\.(\d{10})\.([\w-]{43})$/.exec(link) : null;
  if (!m || Number(m[3]) * 1000 < now) return null;
  return same(m[4]!, mac(secret, 'link', `${m[1]}.${m[2]}.${m[3]}`)) ? { room: m[1]!, role: m[2] as Role } : null;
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
  if (dot < 0 || !/^(tutor|student)-[0-9a-f-]{36}$/.test(identity)) return null;
  return same(seat.slice(dot + 1), mac(secret, 'seat', room, identity)) ? identity : null;
}

/** The passcode check of the stand-in sign-in. */
export function passcodeOk(secret: string, want: string, given: unknown): boolean {
  return want.length >= 12 && typeof given === 'string' && same(mac(secret, 'pass', given), mac(secret, 'pass', want));
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
/** A display name, or null. */
export function cleanName(value: unknown): string | null {
  const name = typeof value === 'string' ? value.trim() : '';
  return name && [...name].length <= 40 && !CONTROL.test(name) ? name : null;
}

/**
 * POST /api/lesson {"passcode"}: the tutor opens a lesson and gets two links,
 * one for the tutor and one to send to the student. In your app this is the
 * booked lesson: take the room name from the booking and check that the
 * signed-in user is its tutor.
 */
export function openLesson(secret: string, tutorPasscode: string, body: unknown, now = Date.now()): Answer {
  if (tutorPasscode.length < 12) return { status: 500, body: { error: 'Set TUTOR_PASSCODE (12 or more characters) on the server' } };
  if (!passcodeOk(secret, tutorPasscode, (body as { passcode?: unknown } | null)?.passcode)) return { status: 403, body: { error: 'wrong passcode' } };
  const room = `lesson-${randomBytes(6).toString('hex')}`;
  const until = Math.floor(now / 1000) + LINK_SECONDS;
  return { status: 200, body: { room, tutor: linkFor(secret, room, 'tutor', until), student: linkFor(secret, room, 'student', until) } };
}

/** POST /api/token {"link", "name", "seat"?}: a token for the lesson's room, as the tutor or the student. */
export function issueToken(tokens: AccessToken, secret: string, body: unknown): Answer {
  const b = (body ?? {}) as { link?: unknown; name?: unknown; seat?: unknown };
  // The link says which room and which role: a page cannot ask for others.
  const lesson = lessonOf(secret, b.link);
  if (!lesson) return { status: 403, body: { error: 'link: not a lesson of this server, or expired' } };
  const name = cleanName(b.name);
  if (!name) return { status: 400, body: { error: 'name: 1 to 40 characters' } };
  const kept = b.seat === undefined ? null : identityOf(secret, lesson.room, b.seat);
  if (b.seat !== undefined && (!kept || !kept.startsWith(`${lesson.role}-`))) return { status: 400, body: { error: 'seat: not for this lesson' } };
  const identity = kept ?? `${lesson.role}-${randomUUID()}`;

  const token = tokens.mint({
    room: lesson.room,
    identity,
    name,
    metadata: JSON.stringify({ role: lesson.role }),
    ttl: 600, // seconds to join; people already in the lesson stay connected
    grants: { ...GRANTS, sources: [...GRANTS.sources] },
  });
  return { status: 200, body: { token, identity, role: lesson.role, room: lesson.room, seat: seatFor(secret, lesson.room, identity) } };
}
