// The consultant's mock sign-in (one passcode) and the client's cookie id,
// with no Nuxt or h3 in it, so the tests can call it directly.
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

export const CONSULTANT_COOKIE = 'paid-consultation-consultant';
export const SESSION_SECONDS = 12 * 3600;
export const CLIENT_COOKIE = 'paid-consultation-client';
export const CLIENT_COOKIE_SECONDS = 180 * 24 * 3600;

function sign(passcode: string, value: string): string {
  return createHmac('sha256', passcode).update(value).digest('base64url');
}

/** Compares digests, so that the time taken says nothing about the passcode. */
export function same(a: string, b: string): boolean {
  return timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
}

/** The value of the consultant's cookie: its expiry and an HMAC of it, keyed with the passcode. */
export function sessionValue(passcode: string, nowMs: number): string {
  const expires = Math.floor(nowMs / 1000) + SESSION_SECONDS;
  return `${expires}.${sign(passcode, `consultant.${expires}`)}`;
}

/**
 * True for a cookie value made by sessionValue that has not expired. It is
 * signed with the passcode, so changing the passcode signs everyone out.
 */
export function isSession(passcode: string, value: string | undefined, nowMs: number): boolean {
  const m = value?.match(/^(\d+)\.([\w-]+)$/);
  if (!m || Number(m[1]) * 1000 < nowMs) return false;
  return same(m[2]!, sign(passcode, `consultant.${m[1]}`));
}

/** A client id this application made: "c-" and a UUID. */
export function isClientId(value: string | undefined): value is string {
  return value !== undefined && /^c-[0-9a-f-]{36}$/.test(value);
}

export function newClientId(): string {
  return `c-${randomUUID()}`;
}

export type Role = 'consultant' | 'client';

/** The role in ?as=, or null. */
export function roleOf(value: unknown): Role | null {
  return value === 'consultant' || value === 'client' ? value : null;
}
