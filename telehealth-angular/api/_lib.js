// Helpers of the functions in api/. Vercel does not turn files whose name
// starts with "_" into functions. server/index.ts imports the same files, so
// your computer, Render and Vercel run the same code.
import { createHash, createHmac, randomInt, timingSafeEqual } from 'node:crypto';

import { AccessToken, PurpleumeClient } from '@purpleume/server';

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

/** What the functions use of the REST client; the tests pass a stand-in. @typedef {Pick<PurpleumeClient, 'rooms'>} Rest */
/** @type {Rest | undefined} */
let client;
/** The REST API: End visit closes the room. */
export function rest() {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}
/** @param {Rest} fake */
export function setRest(fake) {
  client = fake;
}

/**
 * An HMAC with a key of this app's own, derived from the API key secret.
 * @param {string} kind
 * @param {string} value
 */
function mac(kind, value) {
  return createHmac('sha256', apiSecret()).update(`telehealth-angular ${kind}\n${value}`).digest('base64url');
}

/** @param {string} a @param {string} b */
function same(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Compares a passcode with the one in the environment variable `name`, in
 * constant time. The passcode stands in for your clinicians' sign-in.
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

// Visit links: a visit id is ten random characters and a MAC of them. Only
// this server can make an id that passes roomOf, so a made-up link is refused
// before the store is asked. Letters and digits that are hard to mix up.
const ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';

/** A new visit id, like "k7mq2dxp4a-3f9c0a1b2c3d". */
export function newVisitId() {
  let random = '';
  for (let i = 0; i < 10; i++) random += ALPHABET[randomInt(ALPHABET.length)];
  return `${random}-${visitTag(random)}`;
}
/** @param {string} random */
function visitTag(random) {
  return createHash('sha256').update(mac('visit', random)).digest('hex').slice(0, 12);
}

/**
 * The room of a visit id this server made, or null for any other string.
 * @param {unknown} id
 */
export function roomOf(id) {
  if (typeof id !== 'string') return null;
  const m = id.match(/^([a-km-np-z2-9]{10})-([0-9a-f]{12})$/);
  if (!m || !same(visitTag(m[1]), m[2])) return null;
  return `visit-${m[1]}`;
}

/**
 * The path segment at `index` of the request URL: /api/visits/<id>/... is 3,
 * /api/clinic/visits/<id>/... is 4. Vercel and server/index.ts both pass the
 * whole URL.
 * @param {Request} request
 * @param {number} index
 */
export function segment(request, index) {
  return new URL(request.url).pathname.split('/')[index] ?? '';
}

// Signed, HTTP-only cookies: who the clinician is, and who the patient of a
// visit is. The browser can read nothing from them and change nothing in them.
// They stand in for your sign-in.
const SESSION_SECONDS = 12 * 3600;
export const CLINICIAN_COOKIE = 'th-clinician';
export const PATIENT_COOKIE = 'th-patient';

/** @typedef {{ identity: string, name: string }} Clinician */
/** @typedef {{ visit: string, identity: string, name: string }} Patient */

/**
 * The cookie's value: the session as base64url JSON with an expiry, and a MAC.
 * @param {string} cookie
 * @param {object} session
 */
export function seal(cookie, session, now = Date.now()) {
  const data = Buffer.from(JSON.stringify({ ...session, exp: Math.floor(now / 1000) + SESSION_SECONDS })).toString('base64url');
  return `${data}.${mac(cookie, data)}`;
}

/**
 * The session in a cookie's value, or null when it is missing, changed or expired.
 * @param {string} cookie
 * @param {string | undefined} value
 * @returns {any}
 */
export function unseal(cookie, value, now = Date.now()) {
  const m = value?.match(/^([\w-]+)\.([\w-]+)$/);
  if (!m || !same(m[2], mac(cookie, m[1]))) return null;
  const session = JSON.parse(Buffer.from(m[1], 'base64url').toString());
  return session.exp * 1000 > now ? session : null;
}

/**
 * A Set-Cookie header; the clinician cookie goes only to /api/clinic, the
 * patient cookie only to /api/visits.
 * @param {string} cookie
 * @param {object | null} session null clears it
 */
export function cookieHeader(cookie, session) {
  const path = cookie === CLINICIAN_COOKIE ? '/api/clinic' : '/api/visits';
  const secure = process.env.NODE_ENV === 'production' || process.env.VERCEL ? '; Secure' : '';
  const value = session ? seal(cookie, session) : '';
  return `${cookie}=${value}; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=${session ? SESSION_SECONDS : 0}${secure}`;
}

/**
 * The session of a request in `cookie`, or null.
 * @param {Request} request
 * @param {string} cookie
 */
export function sessionOf(request, cookie) {
  const value = (request.headers.get('cookie') ?? '')
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${cookie}=`))
    ?.slice(cookie.length + 1);
  return unseal(cookie, value);
}

/**
 * The signed-in clinician, or null.
 * @param {Request} request
 * @returns {Clinician | null}
 */
export function clinicianOf(request) {
  return sessionOf(request, CLINICIAN_COOKIE);
}

/**
 * The patient cookie, when it is for this visit.
 * @param {Request} request
 * @param {string} visit
 * @returns {Patient | null}
 */
export function patientOf(request, visit) {
  const patient = sessionOf(request, PATIENT_COOKIE);
  return patient && patient.visit === visit ? patient : null;
}
