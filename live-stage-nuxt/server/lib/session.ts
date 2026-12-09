// The viewer's cookie and the host's sign-in, with no Nuxt or h3 in it, so
// the tests can call it directly. server/utils/live-stage.ts reads and sets
// the cookies.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/** The cookie that holds a viewer's random id. */
export const VIEWER_COOKIE = 'live-stage-viewer';
/** The cookie that says the host has signed in. */
export const HOST_COOKIE = 'live-stage-host';
/** How long the host stays signed in. */
export const HOST_SESSION_SECONDS = 12 * 3600;

/** A viewer id this application made: "v-" and a UUID. */
export function isViewerId(value: unknown): value is string {
  return typeof value === 'string' && /^v-[0-9a-f-]{36}$/.test(value);
}

export function newViewerId(): string {
  return `v-${crypto.randomUUID()}`;
}

/** A display name as typed by a viewer: one line, at most 40 characters. */
export function cleanName(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
}

/** The passcode as configured, or an error message when it is too short to be safe. */
export function checkPasscode(passcode: string): string | null {
  if (!passcode) return 'Set HOST_PASSCODE (see .env.example).';
  // The sign-in page is public: a short passcode could be guessed.
  if (passcode.length < 12) return 'HOST_PASSCODE must be at least 12 characters.';
  return null;
}

/** Compares digests, so the time taken says nothing about the passcode. */
export function same(a: string, b: string): boolean {
  return timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
}

// Changing either the passcode or the API key signs every host out.
function sign(apiSecret: string, passcode: string, expires: number): string {
  const key = createHmac('sha256', apiSecret).update(`live-stage-host:${passcode}`).digest();
  return createHmac('sha256', key).update(`host:${expires}`).digest('base64url');
}

/** The value of the host's cookie, valid until `now` plus 12 hours. */
export function hostCookie(apiSecret: string, passcode: string, now = Date.now()): string {
  const expires = Math.floor(now / 1000) + HOST_SESSION_SECONDS;
  return `${expires}.${sign(apiSecret, passcode, expires)}`;
}

/** True when the cookie value was made by hostCookie() and has not expired. */
export function isHostCookie(apiSecret: string, passcode: string, value: string | undefined, now = Date.now()): boolean {
  const [expires, mac] = (value ?? '').split('.');
  if (!/^\d+$/.test(expires ?? '') || !mac) return false;
  if (Number(expires) < now / 1000) return false;
  return same(mac, sign(apiSecret, passcode, Number(expires)));
}
