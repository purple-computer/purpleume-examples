// Helpers of the functions in api/. Vercel does not turn files whose name
// starts with "_" into functions. server/index.ts imports the same files, so
// your computer, Render and Vercel run the same code. Server-side only.
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';

import { AccessToken, PurpleumeClient } from '@purpleume/server';
import { Redis } from '@upstash/redis';

import { CLASS_SECONDS, MemoryStore, RedisStore, TEACHER_IDENTITY } from './_store.js';

export { TEACHER_IDENTITY };

/** @typedef {import('./_store.js').Session} Session */
/** @typedef {import('./_store.js').Store} Store */

/** A missing or wrong setting: answered as a 500 that says what to set. */
export class ConfigError extends Error {}

function apiSecret() {
  const secret = process.env.PURPLEUME_API_SECRET;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return secret;
}

/** @type {AccessToken | undefined} */
let tokens;
/** @type {Pick<PurpleumeClient, 'rooms' | 'participants'> | undefined} */
let client;

/** Signs connection tokens locally, without a request to purpleUMe. */
export function accessToken() {
  return (tokens ??= new AccessToken({ apiSecret: apiSecret() }));
}

/** The REST API: messages from the server, muting a student, closing the room. */
export function purpleume() {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}
/**
 * For the tests: a stand-in for the REST client.
 * @param {Pick<PurpleumeClient, 'rooms' | 'participants'>} fake
 */
export function setPurpleume(fake) {
  client = fake;
}

/**
 * Checks the teacher's passcode. This stands in for your sign-in: replace it
 * with your own accounts before real classes.
 * @param {unknown} given
 */
export function teacherPasscodeMatches(given) {
  const expected = process.env.TEACHER_PASSCODE ?? '';
  if (expected.length < 8) throw new ConfigError('Set TEACHER_PASSCODE to at least 8 characters (see .env.example).');
  if (typeof given !== 'string') return false;
  // Compare digests in constant time, so the answer time says nothing about
  // how much of the passcode was right.
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

/** Longest display name a student can give, in characters. */
export const MAX_NAME_LENGTH = 40;

/**
 * A student's display name as the class will see it: control characters
 * removed, spaces collapsed, at most MAX_NAME_LENGTH characters. Empty when
 * nothing usable is left. Angular shows it as text, never as HTML.
 * @param {unknown} input
 */
export function cleanName(input) {
  if (typeof input !== 'string') return '';
  const text = input
    .normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  return [...text].slice(0, MAX_NAME_LENGTH).join('').trim();
}

/** @type {Store | undefined} */
let theStore;

/** The store: Upstash Redis when it is configured, memory otherwise (not on Vercel). */
export function store() {
  if (theStore) return theStore;
  // The Upstash integration on Vercel sets KV_REST_API_*; a database created
  // on upstash.com gives UPSTASH_REDIS_REST_*. Either works.
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) {
    theStore = new RedisStore(new Redis({ url, token }));
  } else if (process.env.VERCEL) {
    // Each request can run in a different instance on Vercel: classes kept in
    // memory would be found by almost nobody.
    throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  } else {
    theStore = new MemoryStore();
  }
  return theStore;
}
/**
 * For the tests: a fresh store.
 * @param {Store} s
 */
export function setStore(s) {
  theStore = s;
}

export const COOKIE = 'online-class-session';

/**
 * The random id in the session cookie, or null. It is never shown to anyone else.
 * @param {Request} request
 */
export function sessionId(request) {
  const id = (request.headers.get('cookie') ?? '')
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  return id && /^[0-9a-f-]{36}$/.test(id) ? id : null;
}

/**
 * The session behind the visitor's cookie, or null.
 * @param {Request} request
 */
export async function currentSession(request) {
  const id = sessionId(request);
  return id ? store().getSession(id) : null;
}

/**
 * Starts a new session for the visitor: a new random cookie, whatever they had
 * before. Returns the Set-Cookie header.
 * @param {Session} session
 */
export async function startSession(session) {
  const id = randomUUID();
  await store().setSession(id, session);
  const secure = process.env.NODE_ENV === 'production' || process.env.VERCEL ? '; Secure' : '';
  return `${COOKIE}=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${CLASS_SECONDS}${secure}`;
}

/**
 * Forgets the visitor's session. Returns the Set-Cookie header that clears the cookie.
 * @param {Request} request
 */
export async function endSession(request) {
  const id = sessionId(request);
  if (id) await store().deleteSession(id);
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

/**
 * The client's IP address as Vercel or server/index.ts reports it, or "" for
 * the loopback address (your computer): everyone there shares it, so it says
 * nothing about who they are.
 * @param {Request} request
 */
export function clientIp(request) {
  const ip = (request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim();
  return ip === '::1' || /^(::ffff:)?127\./i.test(ip) ? '' : ip;
}

/**
 * Answers 429 when the client is over the limit for this kind of request:
 * `limit` per session (when there is one) and four times that per IP address.
 * Without a session the IP address is all there is, so it gets `limit` alone.
 * @param {Request} request
 * @param {string | null} who
 * @param {string} kind
 * @param {number} limit
 * @param {number} windowSeconds
 */
export async function limited(request, who, kind, limit, windowSeconds) {
  const ip = clientIp(request);
  let ok = true;
  if (who) ok = await store().hit(`${kind}:id:${who}`, limit, windowSeconds);
  if (ok && ip) ok = await store().hit(`${kind}:ip:${ip}`, who ? limit * 4 : limit, windowSeconds);
  // Without an IP address (your computer, or your own server without a proxy)
  // requests without a session share one counter.
  if (ok && !ip && !who) ok = await store().hit(`${kind}:anonymous`, limit, windowSeconds);
  return ok ? null : json({ error: 'too many requests, slow down' }, 429);
}

/**
 * @param {unknown} body
 * @param {number} [status]
 * @param {Record<string, string>} [headers]
 */
export function json(body, status = 200, headers = {}) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } });
}

/**
 * A connection token for the session's class. The room and the identity come
 * from the server; whether a student may publish comes from the store, where
 * only the teacher can change it.
 * @param {Session} session
 * @param {string} room
 */
export async function mintFor(session, room) {
  // purpleume:excerpt start
  const base = {
    room,
    identity: session.identity,
    ttl: 600, // seconds to join; people already in the class stay connected
    // Moderate this participant's video, whatever the project's default is.
    moderation: true,
  };
  if (session.role === 'teacher') {
    return accessToken().mint({
      ...base,
      name: 'Teacher',
      metadata: JSON.stringify({ role: 'teacher' }),
      // Written out: a token without grants allows everything.
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: true },
    });
  }
  const allowed = await store().isAllowed(session.code, session.identity);
  return accessToken().mint({
    ...base,
    name: session.name,
    metadata: JSON.stringify({ role: 'student' }),
    grants: allowed
      ? { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true }
      : // Watches, listens and chats. Publishing anything is refused.
        { publish: false, subscribe: true, sources: [], message: true },
  });
  // purpleume:excerpt end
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
