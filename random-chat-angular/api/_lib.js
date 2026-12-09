// Helpers of the functions in api/. Vercel does not turn files whose name
// starts with "_" into functions. server/index.ts imports the same files, so
// your computer, Render and Vercel run the same code.
import { createHmac, randomUUID } from 'node:crypto';

import { AccessToken, ApiError, PurpleumeClient } from '@purpleume/server';
import { Redis } from '@upstash/redis';

import { MemoryStore, RedisStore } from './_store.js';

/** A missing or wrong setting: answered as a 500 that says what to set. */
export class ConfigError extends Error {}

/** How long someone who was reported or flagged stays out of matching. */
export const BAN_SECONDS = 24 * 3600;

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

/** @typedef {Pick<PurpleumeClient, 'participants'>} Rest What the functions use of the REST client. */
/** @type {Rest | undefined} */
let client;
/** The REST API: removing a participant who was reported or flagged. */
export function purpleume() {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}
/** For the tests: a stand-in REST client. @param {Rest} fake */
export function setPurpleume(fake) {
  client = fake;
}

/** @type {import('./_store.js').Store | undefined} */
let theStore;
/** The queue: in Upstash Redis when it is set, in memory otherwise. */
export function store() {
  if (theStore) return theStore;
  // The Upstash integration on Vercel sets KV_REST_API_*; a database created
  // on upstash.com gives UPSTASH_REDIS_REST_*. Either works.
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) {
    theStore = new RedisStore(new Redis({ url, token }));
  } else if (process.env.VERCEL) {
    // Each request can run in a different instance on Vercel: a queue in
    // memory would pair almost nobody.
    throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  } else {
    theStore = new MemoryStore();
  }
  return theStore;
}
/** For the tests: a fresh store. @param {import('./_store.js').Store} s */
export function setStore(s) {
  theStore = s;
}

// The visitor's identity, made from a random id in a cookie on the first visit.
// People are anonymous here, so this is all the server knows about them.
export const COOKIE = 'random-chat-id';

/**
 * The identity shown in the room for a cookie value. It is an HMAC of the
 * value, not the value itself: the other person sees the identity, and with
 * the cookie value they could act as this visitor (leave, report as them).
 * @param {string} cookieValue
 */
export function identityOf(cookieValue) {
  const mac = createHmac('sha256', apiSecret()).update(`random-chat identity\n${cookieValue}`).digest('hex');
  return `v-${mac.slice(0, 32)}`;
}

/**
 * The visitor of a request. With `create`, a visitor without the cookie gets
 * a new one, returned as a Set-Cookie header to send back.
 * @param {Request} request
 * @param {boolean} create
 * @returns {{ id: string | null, setCookie?: string }}
 */
export function visitor(request, create) {
  const value = (request.headers.get('cookie') ?? '')
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  if (value && /^u-[0-9a-f-]{36}$/.test(value)) return { id: identityOf(value) };
  if (!create) return { id: null };
  const fresh = `u-${randomUUID()}`;
  const secure = process.env.NODE_ENV === 'production' || process.env.VERCEL ? '; Secure' : '';
  return { id: identityOf(fresh), setCookie: `${COOKIE}=${fresh}; Path=/api; HttpOnly; SameSite=Lax; Max-Age=${30 * 24 * 3600}${secure}` };
}

/**
 * The client's IP address as the hosting platform reports it, or "" when
 * nobody in front of the server says (on your computer). server/index.ts
 * passes X-Forwarded-For on only with TRUST_PROXY=1.
 * @param {Request} request
 */
export function clientIp(request) {
  const forwarded = request.headers.get('x-forwarded-for');
  const ip = forwarded ? forwarded.split(',')[0].trim() : '';
  // Everyone on your computer shares the loopback address: it says nothing about who they are.
  return ip === '::1' || /^(::ffff:)?127\./i.test(ip) ? '' : ip;
}

/**
 * Answers 429 when the client is over the limit for this kind of request.
 * @param {Request} request
 * @param {string} id
 * @param {string} kind
 * @param {number} limit
 * @param {number} windowSeconds
 */
export async function limited(request, id, kind, limit, windowSeconds) {
  const ip = clientIp(request);
  const ok = (await store().hit(`${kind}:id:${id}`, limit, windowSeconds)) && (!ip || (await store().hit(`${kind}:ip:${ip}`, limit * 4, windowSeconds)));
  return ok ? null : json({ error: 'too many requests, slow down' }, 429);
}

// purpleume:excerpt start
/**
 * A connection token for one match: the room and the identity come from the server.
 * @param {string} room
 * @param {string} identity
 */
export function mint(room, identity) {
  return accessToken().mint({
    room,
    identity,
    ttl: 600, // seconds to join; people already in the call stay connected
    // Written out: a token without grants allows everything.
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true },
    // Moderate this participant's video, whatever the project's default is.
    moderation: true,
  });
}

/**
 * Takes someone out of the call and out of matching for a day: after a
 * report, or when moderation flags their video. The ban in the store comes
 * first, so that they stay out even if the request to purpleUMe fails.
 * @param {string} room
 * @param {string} identity
 * @param {string} ip
 */
export async function removeAndBan(room, identity, ip) {
  await store().ban(identity, ip, BAN_SECONDS);
  try {
    // Out of the room now, and kept out of it until their token expires.
    await purpleume().participants.remove(room, identity, { ban: true });
  } catch (err) {
    // not_found: they had already left.
    if (!(err instanceof ApiError && err.code === 'not_found')) throw err;
  }
}
// purpleume:excerpt end
