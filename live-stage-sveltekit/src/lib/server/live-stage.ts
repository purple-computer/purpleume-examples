// Shared by the endpoints in src/routes/api and the host page. Server code
// only ($lib/server): SvelteKit refuses to bundle it into the browser.
import { json, type Cookies, type RequestEvent, type RequestHandler } from '@sveltejs/kit';
import { AccessToken, PurpleumeClient } from '@purpleume/server';
import { Redis } from '@upstash/redis';
import * as env from '$app/env/private';

import { isLoopback } from './ip.ts';
import { MemoryStore } from './memory-store.ts';
import { RedisStore } from './redis-store.ts';
import { HOST_COOKIE, HOST_SESSION_SECONDS, VIEWER_COOKIE, checkPasscode, hostCookie, isHostCookie, isViewerId, newViewerId, same } from './session.ts';
import type { Store } from './store.ts';
import { ROOM } from './tokens.ts';

/** A setting is missing: answered as a 500 that says what to do. */
export class ConfigError extends Error {}

/** An answer with a status and { error }, thrown from inside a handler. */
export class HttpAnswer extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function apiSecret(): string {
  if (!env.PURPLEUME_API_SECRET) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return env.PURPLEUME_API_SECRET;
}

function hostPasscode(): string {
  const passcode = env.HOST_PASSCODE ?? '';
  const problem = checkPasscode(passcode);
  if (problem) throw new ConfigError(problem);
  return passcode;
}

/** The room everyone joins: ROOM_NAME, or live-stage. */
export function roomName(): string {
  const name = env.ROOM_NAME ?? '';
  if (name && !/^[A-Za-z0-9_.:-]{1,128}$/.test(name)) throw new ConfigError('ROOM_NAME: letters, digits and _ . : - only.');
  return name || ROOM;
}

let tokens: { secret: string; signer: AccessToken } | undefined;
let client: { secret: string; api: PurpleumeClient } | undefined;

/** Signs connection tokens locally, without a request to purpleUMe. */
export function accessToken(): AccessToken {
  const secret = apiSecret();
  if (tokens?.secret !== secret) tokens = { secret, signer: new AccessToken({ apiSecret: secret }) };
  return tokens.signer;
}

/** The REST API: removing a guest from the stage. */
export function purpleume(): PurpleumeClient {
  const secret = apiSecret();
  if (client?.secret !== secret) client = { secret, api: new PurpleumeClient({ apiSecret: secret }) };
  return client.api;
}

// Kept on globalThis so that the development server's reloads keep one stage.
const g = globalThis as typeof globalThis & { liveStageStore?: Store };

export function store(): Store {
  if (g.liveStageStore) return g.liveStageStore;
  const url = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN;
  if (url && token) {
    // Names are text that viewers type: keep them as strings.
    g.liveStageStore = new RedisStore(new Redis({ url, token, automaticDeserialization: false }));
  } else if (process.env.VERCEL) {
    // Each request can run in a different instance on Vercel: a stage in
    // memory would forget raised hands between two requests.
    throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  } else {
    g.liveStageStore = new MemoryStore();
  }
  return g.liveStageStore;
}

/**
 * The viewer's identity: a random id in a cookie, made on the first visit.
 * Viewers are anonymous here, so this is all the server knows about them.
 * With create false, a visitor without the cookie gets null.
 */
export function viewerId(cookies: Cookies, create: boolean): string | null {
  const value = cookies.get(VIEWER_COOKIE);
  if (isViewerId(value)) return value;
  if (!create) return null;
  const fresh = newViewerId();
  cookies.set(VIEWER_COOKIE, fresh, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 30 * 24 * 3600 });
  return fresh;
}

// The host's sign-in. This is a stand-in for your own sign-in: one shared
// passcode, checked on the server, and a signed cookie that lasts 12 hours.

/** Checks the passcode and, when it is right, sets the host's cookie. */
export function signInHost(cookies: Cookies, passcode: unknown): boolean {
  if (typeof passcode !== 'string' || !same(passcode, hostPasscode())) return false;
  cookies.set(HOST_COOKIE, hostCookie(apiSecret(), hostPasscode()), { httpOnly: true, sameSite: 'strict', path: '/', maxAge: HOST_SESSION_SECONDS });
  return true;
}

export function signOutHost(cookies: Cookies): void {
  cookies.delete(HOST_COOKIE, { path: '/' });
}

export function isHost(cookies: Cookies): boolean {
  return isHostCookie(apiSecret(), hostPasscode(), cookies.get(HOST_COOKIE));
}

/** Throws 401 unless the request carries a valid host cookie. */
export function requireHost(cookies: Cookies): void {
  if (!isHost(cookies)) throw new HttpAnswer(401, 'sign in as the host');
}

/**
 * The client's IP address as the hosting platform reports it, or "" when the
 * application runs without a proxy in front (on your computer). Behind your
 * own proxy, make sure it sets X-Forwarded-For and that clients cannot.
 */
export function clientIp(event: Pick<RequestEvent, 'request' | 'getClientAddress'>): string {
  let ip = event.request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? '';
  if (!ip) {
    try {
      ip = event.getClientAddress();
    } catch {
      ip = '';
    }
  }
  // On your computer everyone shares the loopback address, so it says
  // nothing about who they are.
  return isLoopback(ip) ? '' : ip;
}

/**
 * Throws 429 when the client is over the limit for this kind of request.
 * Viewers behind one network share an IP address, so the per-IP limit is
 * higher than the per-viewer one.
 */
export async function limit(event: Pick<RequestEvent, 'request' | 'getClientAddress'>, id: string, kind: string, max: number, windowSeconds: number): Promise<void> {
  const s = store();
  const ip = clientIp(event);
  const ok = (await s.hit(`${kind}:id:${id}`, max, windowSeconds)) && (!ip || (await s.hit(`${kind}:ip:${ip}`, max * 20, windowSeconds)));
  if (!ok) throw new HttpAnswer(429, 'too many requests, slow down');
}

/** The viewer's id, or 404 when this browser has not joined yet. */
export function joinedViewer(cookies: Cookies): string {
  const id = viewerId(cookies, false);
  if (!id) throw new HttpAnswer(404, 'join first');
  return id;
}

/** Reads a JSON body, or {} when there is none or it is not JSON. */
export async function jsonBody(request: Request): Promise<Record<string, unknown>> {
  const value: unknown = await request.json().catch(() => null);
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

/** The "viewer" field of the host's request, checked. */
export async function viewerField(request: Request): Promise<string> {
  const viewer = (await jsonBody(request)).viewer;
  if (!isViewerId(viewer)) throw new HttpAnswer(400, 'viewer is required');
  return viewer;
}

/**
 * A POST endpoint that answers JSON { error } for HttpAnswer and for a missing
 * setting, and is never cached. A handler that returns nothing answers 204.
 */
export function endpoint(run: (event: RequestEvent) => Promise<object | void>): RequestHandler {
  return async (event) => {
    const headers = { 'cache-control': 'no-store' };
    try {
      const result = await run(event);
      return result === undefined ? new Response(null, { status: 204, headers }) : json(result, { headers });
    } catch (err) {
      if (err instanceof HttpAnswer) return json({ error: err.message }, { status: err.status, headers });
      if (err instanceof ConfigError) {
        console.error(err.message);
        return json({ error: err.message }, { status: 500, headers });
      }
      throw err;
    }
  };
}
