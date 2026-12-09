// Helpers of the functions in api/. Vercel does not turn files whose name
// starts with "_" into functions. server/index.ts imports the same files, so
// your computer, Render and Vercel run the same code.
import { createHash, createHmac, randomInt, timingSafeEqual } from 'node:crypto';

import { AccessToken } from '@purpleume/server';

/** A missing or wrong setting: answered as a 500 that says what to set. */
export class ConfigError extends Error {}

/**
 * @param {unknown} body
 * @param {number} [status]
 * @param {Record<string, string>} [headers]
 */
export function json(body, status = 200, headers = {}) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } });
}

/**
 * Runs a handler and turns a missing setting into a 500 that says what to do.
 * @param {() => Promise<Response>} run
 */
export async function handle(run) {
  try {
    return await run();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      return json({ error: err.message }, 500);
    }
    throw err;
  }
}

/**
 * A JSON body, or {} when it is not JSON.
 * @param {Request} request
 * @returns {Promise<Record<string, unknown>>}
 */
export async function body(request) {
  try {
    const value = await request.json();
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

function apiSecret() {
  const secret = process.env.PURPLEUME_API_SECRET;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return secret;
}

/** @type {AccessToken | undefined} */
let tokens;
/** Signs connection tokens locally, without a request to purpleUMe. */
export function accessToken() {
  return (tokens ??= new AccessToken({ apiSecret: apiSecret() }));
}

/**
 * An HMAC with a key of this app's own, derived from the API key secret.
 * @param {string} kind
 * @param {string} value
 */
function mac(kind, value) {
  return createHmac('sha256', apiSecret()).update(`group-video-call-angular ${kind}\n${value}`).digest('base64url');
}

/** @param {string} a @param {string} b */
function same(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Compares a passcode with the one in the environment variable `name`, in
 * constant time. The passcode stands in for your sign-in.
 * @param {string} name
 * @param {unknown} given
 */
export function passcodeMatches(name, given) {
  const expected = process.env[name] ?? '';
  if (expected.length < 12) throw new ConfigError(`Set ${name} to at least 12 characters (see .env.example).`);
  if (typeof given !== 'string') return false;
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * A display name: without control characters, trimmed, at most 40 characters.
 * @param {unknown} value
 */
export function cleanName(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 40);
}

// Meeting links without a database: a meeting id is ten random characters
// and a MAC of them. Only this server can make an id that passes roomOf, so a
// made-up link gets no token. Letters and digits that are hard to mix up.
const ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';

/** A new meeting id, like "k7mq2dxp4a-3f9c0a1b2c3d". */
export function newMeetingId() {
  let random = '';
  for (let i = 0; i < 10; i++) random += ALPHABET[randomInt(ALPHABET.length)];
  return `${random}-${meetingTag(random)}`;
}
/** @param {string} random */
function meetingTag(random) {
  return createHash('sha256').update(mac('meeting', random)).digest('hex').slice(0, 12);
}

/**
 * The room of a meeting id this server made, or null for any other string.
 * @param {unknown} id
 */
export function roomOf(id) {
  if (typeof id !== 'string') return null;
  const m = id.match(/^([a-km-np-z2-9]{10})-([0-9a-f]{12})$/);
  if (!m || !same(meetingTag(m[1]), m[2])) return null;
  return `meet-${m[1]}`;
}

/**
 * The meeting id in /api/meetings/<id>/..., as Vercel and server/index.ts
 * both pass the whole URL.
 * @param {Request} request
 */
export function meetingIdOf(request) {
  return new URL(request.url).pathname.split('/')[3] ?? '';
}

// A stand-in for your sign-in: who the attendee is, in a signed, HTTP-only
// cookie. The browser can read nothing from it and change nothing in it.
export const COOKIE = 'gvc-angular';
const SESSION_SECONDS = 12 * 3600;

/**
 * @typedef {{ meeting: string, identity: string, name: string }} Attendee
 */

/**
 * The cookie's value: the attendee as base64url JSON with an expiry, and a MAC.
 * @param {Attendee} attendee
 */
export function seal(attendee, now = Date.now()) {
  const data = Buffer.from(JSON.stringify({ ...attendee, exp: Math.floor(now / 1000) + SESSION_SECONDS })).toString('base64url');
  return `${data}.${mac('session', data)}`;
}

/**
 * The attendee in a cookie's value, or null when it is missing, changed or expired.
 * @param {string | undefined} value
 * @returns {Attendee | null}
 */
export function unseal(value, now = Date.now()) {
  const m = value?.match(/^([\w-]+)\.([\w-]+)$/);
  if (!m || !same(m[2], mac('session', m[1]))) return null;
  const session = JSON.parse(Buffer.from(m[1], 'base64url').toString());
  return session.exp * 1000 > now ? session : null;
}

/** @param {Attendee} attendee */
export function cookieHeader(attendee) {
  const secure = process.env.NODE_ENV === 'production' || process.env.VERCEL ? '; Secure' : '';
  return `${COOKIE}=${seal(attendee)}; Path=/api/meetings; HttpOnly; SameSite=Lax; Max-Age=${SESSION_SECONDS}${secure}`;
}

/**
 * The attendee of a request, or null.
 * @param {Request} request
 */
export function attendeeOf(request) {
  const value = (request.headers.get('cookie') ?? '')
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  return unseal(value);
}
