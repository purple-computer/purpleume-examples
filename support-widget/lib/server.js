// Shared by the endpoints in api/. Server-side only.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

import { AccessToken, PurpleumeClient } from '@purpleume/server';
import { Redis } from '@upstash/redis';

import { MemoryStore } from './memory-store.js';
import { RedisStore } from './redis-store.js';

export class ConfigError extends Error {}

function apiSecret() {
  const secret = process.env.PURPLEUME_API_SECRET;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return secret;
}

let tokens;
let client;

/** Signs connection tokens locally, without a request to purpleUMe. */
export function accessToken() {
  return (tokens ??= new AccessToken({ apiSecret: apiSecret() }));
}

/** The REST API: closing a call's room when one side hangs up. */
export function purpleume() {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}

// ---- The store ----

const g = globalThis;

export function store() {
  if (g.supportWidgetStore) return g.supportWidgetStore;
  // The Upstash integration on Vercel sets KV_REST_API_*; a database created on
  // upstash.com gives UPSTASH_REDIS_REST_*. Either works.
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) {
    g.supportWidgetStore = new RedisStore(new Redis({ url, token, automaticDeserialization: false }));
  } else if (process.env.VERCEL) {
    // Each request can run in a different instance on Vercel: a queue in
    // memory would lose most visitors.
    throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  } else {
    g.supportWidgetStore = new MemoryStore();
  }
  return g.supportWidgetStore;
}

/** For the tests. */
export function useStore(s) {
  g.supportWidgetStore = s;
}

// ---- Responses ----

export function json(body, status = 200, headers = {}) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } });
}

/** Turns a missing setting into a 500 that says what to do. */
export async function handle(run) {
  try {
    return await run();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      return json({ error: err.message }, 500);
    }
    console.error(err);
    return json({ error: 'internal error' }, 500);
  }
}

export async function body(request) {
  const b = await request.json().catch(() => null);
  return b && typeof b === 'object' ? b : {};
}

/** The client's address. Vercel sets X-Forwarded-For; so does server.mjs. */
export function clientIp(request) {
  return (request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim();
}

/** A 429 when the client is over the limit for this kind of request, else null. */
export async function limited(key, limit, windowSeconds) {
  return (await store().hit(key, limit, windowSeconds)) ? null : json({ error: 'too many requests, slow down' }, 429);
}

// ---- Which sites may embed the widget ----

/** ALLOWED_ORIGINS: the sites that may embed the widget, comma-separated. */
export function allowedOrigins() {
  return (process.env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      try {
        return new URL(s).origin;
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

/** True when the request comes from a page on this server itself. */
function sameHost(request, origin) {
  try {
    return new URL(origin).host === request.headers.get('host');
  } catch {
    return false;
  }
}

/**
 * The CORS headers for a widget request, or null when its origin may not use
 * the widget. Browsers always send Origin on these requests (POST, and the
 * preflight before it), and a page cannot change it. A script outside a
 * browser can, so this decides which sites can embed the widget; it is not
 * a sign-in.
 */
export function corsFor(request) {
  const origin = request.headers.get('origin');
  if (!origin) return null;
  if (!sameHost(request, origin) && !allowedOrigins().includes(origin)) return null;
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'POST',
    'access-control-allow-headers': 'content-type',
    'access-control-max-age': '600',
    vary: 'Origin',
  };
}

/** The answer to the preflight before a widget request. */
export function preflight(request) {
  const cors = corsFor(request);
  return cors ? new Response(null, { status: 204, headers: cors }) : json({ error: 'this site may not use the widget' }, 403, { vary: 'Origin' });
}

/** Runs a widget endpoint: checks the origin, adds the CORS headers. */
export async function widget(request, run) {
  const cors = corsFor(request);
  if (!cors) return json({ error: 'this site may not use the widget' }, 403, { vary: 'Origin' });
  const res = await handle(run);
  for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
  return res;
}

// ---- Visitors: a ticket id and a key that only the widget holds ----

export function newKey() {
  return randomBytes(24).toString('base64url');
}

export function hashKey(key) {
  return createHash('sha256').update(String(key)).digest('hex');
}

function same(a, b) {
  // Compares digests, so that the time taken says nothing about the value.
  return timingSafeEqual(createHash('sha256').update(String(a)).digest(), createHash('sha256').update(String(b)).digest());
}

/** The ticket, when the key is the one the widget got for it. */
export async function visitorTicket(input) {
  if (typeof input.ticket !== 'string' || !/^[0-9a-f-]{36}$/.test(input.ticket) || typeof input.key !== 'string') return null;
  const t = await store().touch(input.ticket);
  return t && same(hashKey(input.key), t.keyHash) ? t : null;
}

// ---- Agents: a mock sign-in with one passcode ----

const AGENT_COOKIE = 'support-agent';
const SESSION_SECONDS = 12 * 3600;

function passcode() {
  const p = process.env.AGENT_PASSCODE;
  if (!p || p.length < 12) throw new ConfigError('Set AGENT_PASSCODE to at least 12 characters (see .env.example).');
  return p;
}

function sign(value) {
  return createHmac('sha256', passcode()).update(`support-widget agent\n${value}`).digest('base64url');
}

/** A cookie value for a new agent session: expiry, session id, agent's name, MAC. */
export function sessionCookie(given, name, secure, now = Date.now()) {
  if (!same(given, passcode())) return null;
  const exp = Math.floor(now / 1000) + SESSION_SECONDS;
  const sid = randomBytes(12).toString('hex');
  const value = `${exp}.${sid}.${Buffer.from(name).toString('base64url')}`;
  const attrs = ['Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${SESSION_SECONDS}`];
  if (secure) attrs.push('Secure');
  return `${AGENT_COOKIE}=${value}.${sign(value)}; ${attrs.join('; ')}`;
}

export function clearedCookie() {
  return `${AGENT_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`;
}

/** The signed-in agent ({ identity, name }) or null. */
export function agentOf(request, now = Date.now()) {
  const cookie = (request.headers.get('cookie') ?? '')
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${AGENT_COOKIE}=`));
  if (!cookie) return null;
  const raw = cookie.slice(AGENT_COOKIE.length + 1);
  const dot = raw.lastIndexOf('.');
  const value = raw.slice(0, dot);
  if (dot < 0 || !same(raw.slice(dot + 1), sign(value))) return null;
  const [exp, sid, name] = value.split('.');
  if (!(Number(exp) * 1000 > now) || !/^[0-9a-f]{24}$/.test(sid ?? '')) return null;
  return { identity: `agent-${sid}`, name: Buffer.from(name ?? '', 'base64url').toString() || 'Support' };
}

/**
 * Agent endpoints answer pages of this server only: the cookie is SameSite,
 * and a request from another site (with the agent's cookie) is refused too.
 */
export function agentRequest(request) {
  const origin = request.headers.get('origin');
  if (origin && !sameHost(request, origin)) return { error: json({ error: 'wrong origin' }, 403) };
  const agent = agentOf(request);
  if (!agent) return { error: json({ error: 'sign in first' }, 401) };
  return { agent };
}

export function isSecure(request) {
  return (request.headers.get('x-forwarded-proto') ?? new URL(request.url).protocol.replace(':', '')) === 'https';
}

// ---- Text checks ----

/** Trims, drops control characters, and cuts to `max` characters. */
export function clean(value, max) {
  if (typeof value !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return [...value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim()].slice(0, max).join('');
}

/** The page the visitor was on, when it is an http(s) URL of the calling site. */
export function cleanPage(value, origin) {
  try {
    const u = new URL(String(value));
    return u.origin === origin ? clean(u.href, 300) : '';
  } catch {
    return '';
  }
}

// ---- Tokens ----

/** The token of one side of a call. The room and the identity come from the server. */
export function mint({ room, identity, name, agent }) {
  return accessToken().mint({
    room,
    identity,
    name,
    ttl: 600, // seconds to join; people already in the call stay connected
    // Written out: a token without grants allows everything. Only the agent
    // may share a screen.
    grants: {
      publish: true,
      subscribe: true,
      sources: agent ? ['camera', 'microphone', 'screen'] : ['camera', 'microphone'],
      message: false,
    },
  });
}
