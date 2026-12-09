// Shared by the functions in api/. Vercel does not turn files whose name
// starts with "_" into functions. server/index.ts imports the same files, so
// your computer, Render and Vercel run the same code.
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

import { AccessToken, ApiError, PurpleumeClient } from '@purpleume/server';
import { Redis } from '@upstash/redis';

import { MemoryStore, RedisStore } from './_store.js';

/** A missing or wrong setting: answered as a 500 that says what to set. */
export class ConfigError extends Error {}

/** The one room of this application. */
export const ROOM = 'live-stage-angular';
/** The host's identity when they go live from the browser. */
export const HOST_IDENTITY = 'host';
/** The identity of a broadcast from OBS over WHIP. */
export const STUDIO_IDENTITY = 'studio';
/** How long OBS can connect with a WHIP token. */
export const WHIP_HOURS = 4;

function apiSecret() {
  const secret = process.env.PURPLEUME_API_SECRET;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return secret;
}

function hostPasscode() {
  const passcode = process.env.HOST_PASSCODE;
  if (!passcode) throw new ConfigError('Set HOST_PASSCODE (see .env.example).');
  // The sign-in page is public: a short passcode could be guessed.
  if (passcode.length < 12) throw new ConfigError('HOST_PASSCODE must be at least 12 characters.');
  return passcode;
}

/** @type {AccessToken | undefined} */
let tokens;
/** Signs connection tokens locally, without a request to purpleUMe. */
export function accessToken() {
  return (tokens ??= new AccessToken({ apiSecret: apiSecret() }));
}

/** @typedef {Pick<PurpleumeClient, 'participants'>} Rest */
/** @type {Rest | undefined} */
let client;
/** The REST API: removing a guest from the stage. */
export function rest() {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}
/** For the tests: a stand-in for the REST client. @param {Rest} fake */
export function setRest(fake) {
  client = fake;
}

/** @type {import('./_store.js').Store | undefined} */
let theStore;
/** @returns {import('./_store.js').Store} */
export function store() {
  if (theStore) return theStore;
  // The Upstash integration on Vercel sets KV_REST_API_*; a database created on
  // upstash.com gives UPSTASH_REDIS_REST_*. Either works.
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) {
    // Names are text that viewers type: keep them as strings.
    theStore = new RedisStore(new Redis({ url, token, automaticDeserialization: false }));
  } else if (process.env.VERCEL) {
    // Each request can run in a different instance on Vercel: a stage in
    // memory would forget raised hands between two requests.
    throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  } else {
    theStore = new MemoryStore();
  }
  return theStore;
}
/** For the tests. @param {import('./_store.js').Store} s */
export function setStore(s) {
  theStore = s;
}

/**
 * @param {unknown} body
 * @param {number} [status]
 * @param {Record<string, string>} [headers]
 */
export function json(body, status = 200, headers = {}) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } });
}

/** @param {Record<string, string>} [headers] */
export function noContent(headers = {}) {
  return new Response(null, { status: 204, headers: { 'cache-control': 'no-store', ...headers } });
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
 * A JSON body, or {} when there is none or it is not JSON.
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

/**
 * A cookie of the request, or undefined.
 * @param {Request} request
 * @param {string} name
 */
function cookie(request, name) {
  return (request.headers.get('cookie') ?? '')
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

/**
 * A Set-Cookie header value, HTTP-only, Secure when deployed.
 * @param {string} name
 * @param {string} value
 * @param {number} maxAge seconds; 0 deletes the cookie
 * @param {'Lax' | 'Strict'} sameSite
 */
function setCookie(name, value, maxAge, sameSite) {
  const secure = process.env.NODE_ENV === 'production' || process.env.VERCEL ? '; Secure' : '';
  return `${name}=${value}; Path=/api; HttpOnly; SameSite=${sameSite}; Max-Age=${maxAge}${secure}`;
}

const VIEWER_COOKIE = 'live-stage-viewer';
const VIEWER_RE = /^v-[0-9a-f-]{36}$/;

/**
 * The viewer's identity: a random id in a cookie. Viewers are anonymous here,
 * so this is all the server knows about them.
 * @param {Request} request
 */
export function viewerId(request) {
  const id = cookie(request, VIEWER_COOKIE);
  return id && VIEWER_RE.test(id) ? id : null;
}

/** A new viewer id and the Set-Cookie header that keeps it for 30 days. */
export function newViewer() {
  const id = `v-${randomUUID()}`;
  return { id, header: setCookie(VIEWER_COOKIE, id, 30 * 24 * 3600, 'Lax') };
}

/** @param {unknown} value */
export function isViewerId(value) {
  return typeof value === 'string' && VIEWER_RE.test(value);
}

/**
 * A display name as typed by a viewer: one line, at most 40 characters.
 * @param {unknown} value
 */
export function cleanName(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
}

// The host's sign-in. This is a stand-in for your own sign-in: one shared
// passcode, checked on the server, and a signed cookie that lasts 12 hours.
const HOST_COOKIE = 'live-stage-host';
const HOST_SESSION_SECONDS = 12 * 3600;

function sessionKey() {
  // Changing either the passcode or the API key signs every host out.
  return createHmac('sha256', apiSecret()).update(`live-stage-host:${hostPasscode()}`).digest();
}

/** @param {number} expires */
function sign(expires) {
  return createHmac('sha256', sessionKey()).update(`host:${expires}`).digest('base64url');
}

/** Compares digests, so the time taken says nothing about the passcode. @param {string} a @param {string} b */
function same(a, b) {
  return timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
}

/**
 * The Set-Cookie header of a signed-in host when the passcode is right, or null.
 * @param {unknown} passcode
 */
export function signInHost(passcode, now = Date.now()) {
  if (typeof passcode !== 'string' || !same(passcode, hostPasscode())) return null;
  const expires = Math.floor(now / 1000) + HOST_SESSION_SECONDS;
  return setCookie(HOST_COOKIE, `${expires}.${sign(expires)}`, HOST_SESSION_SECONDS, 'Strict');
}

export const signOutHeader = setCookie(HOST_COOKIE, '', 0, 'Strict');

/**
 * True when the request carries a valid host cookie.
 * @param {Request} request
 */
export function isHost(request, now = Date.now()) {
  const [expires, mac] = (cookie(request, HOST_COOKIE) ?? '').split('.');
  if (!/^\d+$/.test(expires ?? '') || !mac) return false;
  if (Number(expires) < now / 1000) return false;
  return same(mac, sign(Number(expires)));
}

/** True for 127.0.0.0/8 and ::1, also written as IPv4-mapped IPv6. @param {string} ip */
export function isLoopback(ip) {
  return ip === '::1' || /^(::ffff:)?127\./i.test(ip);
}

/**
 * The client's IP address as Vercel or server/index.ts reports it in
 * X-Forwarded-For, or "" on your computer, where everyone shares the loopback
 * address and it says nothing about who they are.
 * @param {Request} request
 */
export function clientIp(request) {
  const ip = (request.headers.get('x-forwarded-for') ?? '').split(',')[0]?.trim() ?? '';
  return isLoopback(ip) ? '' : ip;
}

/**
 * A 429 when the client is over the limit for this kind of request, or null.
 * Viewers behind one network share an IP address, so the per-IP limit is
 * higher than the per-viewer one.
 * @param {Request} request
 * @param {string} id
 * @param {string} kind
 * @param {number} limit
 * @param {number} windowSeconds
 */
export async function limited(request, id, kind, limit, windowSeconds) {
  const ip = clientIp(request);
  const ok = (await store().hit(`${kind}:id:${id}`, limit, windowSeconds)) && (!ip || (await store().hit(`${kind}:ip:${ip}`, limit * 20, windowSeconds)));
  return ok ? null : json({ error: 'too many requests, slow down' }, 429);
}

// purpleume:excerpt start
/**
 * A viewer's token, decided by the server from what the store says: a
 * view-only token in the audience, a token that can publish on stage.
 * @param {import('./_store.js').Viewer} v
 */
export function viewerToken(v) {
  const name = v.name || 'Guest';
  if (v.state === 'stage') {
    return accessToken().mint({
      room: ROOM,
      identity: v.stageIdentity,
      name,
      ttl: 600, // seconds to join; people already in the room stay connected
      // Written out: a token without grants allows everything.
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
      // Moderate this guest's video, whatever the project's default is.
      moderation: true,
    });
  }
  return accessToken().mint({
    room: ROOM,
    identity: v.id,
    name,
    ttl: 600,
    // Watch only: no track of any source can be published.
    grants: { publish: false, subscribe: true, sources: [], message: false },
  });
}
// purpleume:excerpt end

/** The host's token for the browser: camera and microphone, moderated. */
export function hostToken() {
  return accessToken().mint({
    room: ROOM,
    identity: HOST_IDENTITY,
    name: 'Host',
    ttl: 600,
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
    moderation: true,
  });
}

/**
 * The host's token for OBS over WHIP. It is the stream key: OBS uses the same
 * token each time it connects or reconnects, so it lasts the whole broadcast
 * plus a margin, not 10 minutes like the browser tokens.
 */
export function whipToken() {
  return accessToken().mint({
    room: ROOM,
    identity: STUDIO_IDENTITY, // one encoder at a time: a second one replaces the first
    name: 'Host',
    ttl: WHIP_HOURS * 3600,
    grants: { publish: true, subscribe: false, sources: ['camera', 'microphone'], message: false },
    moderation: true,
  });
}

/**
 * Sends a guest back to the audience: the store first, so that the token the
 * page asks for next is a view-only one, then out of the room. With
 * `ban: true` the stage identity cannot join again until its tokens expire,
 * so a stage token the page still holds is of no use.
 * @param {string} viewer
 */
export async function sendToAudience(viewer) {
  const identity = await store().sendBack(viewer);
  if (!identity) return false;
  try {
    await rest().participants.remove(ROOM, identity, { ban: true });
  } catch (err) {
    // not_found: they had already left the room, or never joined it.
    if (!(err instanceof ApiError && err.code === 'not_found')) throw err;
  }
  return true;
}
