// Visit ids, signed cookies and the clinician passcode, with no SvelteKit in
// it, so the tests can call it directly. Every key is derived from the API key
// secret, so nothing else needs to be configured.
import { createHash, createHmac, randomInt, timingSafeEqual } from 'node:crypto';

/** An HMAC with a key of this app's own, made from the API key secret. */
function mac(secret: string, kind: string, value: string): string {
  return createHmac('sha256', secret).update(`telehealth-sveltekit ${kind}\n${value}`).digest('base64url');
}

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Compares the passcode typed on the sign-in page with CLINICIAN_PASSCODE,
 * in constant time. The passcode stands in for your clinicians' sign-in.
 */
export function passcodeMatches(expected: string, given: unknown): boolean {
  if (typeof given !== 'string') return false;
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

/** A display name: without control characters, trimmed, at most 40 characters. */
export function cleanName(value: unknown): string {
  if (typeof value !== 'string') return '';
  return [...value.replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim()].slice(0, 40).join('');
}

// Visit links: a visit id is ten random characters and a MAC of them. Only
// this server can make an id that passes roomOf, so a made-up link is refused
// before the store is asked. Letters and digits that are hard to mix up.
const ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';
const ID_RE = /^([a-km-np-z2-9]{10})-([0-9a-f]{12})$/;

function visitTag(secret: string, random: string): string {
  return createHash('sha256').update(mac(secret, 'visit', random)).digest('hex').slice(0, 12);
}

/** A new visit id, like "k7mq2dxp4a-3f9c0a1b2c3d". */
export function newVisitId(secret: string): string {
  let random = '';
  for (let i = 0; i < 10; i++) random += ALPHABET[randomInt(ALPHABET.length)];
  return `${random}-${visitTag(secret, random)}`;
}

/** The room of a visit id this server made, or null for any other string. */
export function roomOf(secret: string, id: unknown): string | null {
  if (typeof id !== 'string') return null;
  const m = id.match(ID_RE);
  if (!m || !same(visitTag(secret, m[1]!), m[2]!)) return null;
  return `visit-${m[1]}`;
}

/** The visit id of a room this server named (for the webhook), or null. */
export function visitOfRoom(secret: string, room: unknown): string | null {
  const m = typeof room === 'string' ? room.match(/^visit-([a-km-np-z2-9]{10})$/) : null;
  return m ? `${m[1]}-${visitTag(secret, m[1]!)}` : null;
}

// Signed, HTTP-only cookies: who the clinician is, and who the patient of a
// visit is. The browser can read nothing from them and change nothing in them.
export const SESSION_SECONDS = 12 * 3600;
export const CLINICIAN_COOKIE = 'th-clinician';
export const PATIENT_COOKIE = 'th-patient';

export interface Clinician {
  identity: string;
  name: string;
}
export interface Patient {
  visit: string;
  identity: string;
  name: string;
}

/** The cookie's value: the session as base64url JSON with an expiry, and a MAC. */
export function seal(secret: string, cookie: string, session: object, now = Date.now()): string {
  const data = Buffer.from(JSON.stringify({ ...session, exp: Math.floor(now / 1000) + SESSION_SECONDS })).toString('base64url');
  return `${data}.${mac(secret, cookie, data)}`;
}

/** The session in a cookie's value, or null when it is missing, changed or expired. */
export function unseal<T extends object>(secret: string, cookie: string, value: string | undefined, now = Date.now()): T | null {
  const m = value?.match(/^([\w-]+)\.([\w-]+)$/);
  if (!m || !same(m[2]!, mac(secret, cookie, m[1]!))) return null;
  const session = JSON.parse(Buffer.from(m[1]!, 'base64url').toString()) as T & { exp: number };
  return session.exp * 1000 > now ? session : null;
}
