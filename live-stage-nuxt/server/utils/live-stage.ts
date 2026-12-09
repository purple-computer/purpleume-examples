// Shared by the API routes in server/api. Server-side only: Nuxt auto-imports
// these into server code, never into the page.
import { AccessToken, PurpleumeClient } from '@purpleume/server';
import { Redis } from '@upstash/redis';
import type { H3Event } from 'h3';

import { isLoopback } from '../lib/ip';
import { MemoryStore } from '../lib/memory-store';
import { RedisStore } from '../lib/redis-store';
import { HOST_COOKIE, HOST_SESSION_SECONDS, VIEWER_COOKIE, checkPasscode, hostCookie, isHostCookie, isViewerId, newViewerId, same } from '../lib/session';
import type { Store } from '../lib/store';
import { ROOM } from '../lib/tokens';

/** A setting is missing: answered as a 500 that says what to do. */
export class ConfigError extends Error {}

/**
 * The private runtime config (nuxt.config.ts), never sent to the page. Each
 * value also comes from the name the other examples and the hosting platforms
 * use: PURPLEUME_API_SECRET, HOST_PASSCODE, ROOM_NAME, and UPSTASH_REDIS_REST_* or the
 * KV_REST_API_* that the Upstash integration on Vercel sets.
 */
function settings() {
  const config = useRuntimeConfig();
  const env = process.env;
  return {
    apiSecret: config.purpleumeApiSecret || env.PURPLEUME_API_SECRET || '',
    hostPasscode: config.hostPasscode || env.HOST_PASSCODE || '',
    roomName: config.roomName || env.ROOM_NAME || '',
    redisUrl: config.upstashRedisRestUrl || env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL || '',
    redisToken: config.upstashRedisRestToken || env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN || '',
  };
}

function apiSecret(): string {
  const secret = settings().apiSecret;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return secret;
}

function hostPasscode(): string {
  const passcode = settings().hostPasscode;
  const problem = checkPasscode(passcode);
  if (problem) throw new ConfigError(problem);
  return passcode;
}

/** The room everyone joins: ROOM_NAME, or live-stage. */
export function roomName(): string {
  const name = settings().roomName;
  if (name && !/^[A-Za-z0-9_.:-]{1,128}$/.test(name)) throw new ConfigError('ROOM_NAME: letters, digits and _ . : - only.');
  return name || ROOM;
}

let tokens: AccessToken | undefined;
let client: PurpleumeClient | undefined;

/** Signs connection tokens locally, without a request to purpleUMe. */
export function useAccessToken(): AccessToken {
  return (tokens ??= new AccessToken({ apiSecret: apiSecret() }));
}

/** The REST API: removing a guest from the stage. */
export function usePurpleume(): PurpleumeClient {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}

// Kept on globalThis so that the development server's reloads keep one stage.
const g = globalThis as typeof globalThis & { liveStageStore?: Store };

export function useStore(): Store {
  if (g.liveStageStore) return g.liveStageStore;
  const { redisUrl, redisToken } = settings();
  if (redisUrl && redisToken) {
    // Names are text that viewers type: keep them as strings.
    g.liveStageStore = new RedisStore(new Redis({ url: redisUrl, token: redisToken, automaticDeserialization: false }));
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
export function viewerId(event: H3Event, create: boolean): string | null {
  const value = getCookie(event, VIEWER_COOKIE);
  if (isViewerId(value)) return value;
  if (!create) return null;
  const fresh = newViewerId();
  setCookie(event, VIEWER_COOKIE, fresh, { httpOnly: true, sameSite: 'lax', secure: !import.meta.dev, path: '/', maxAge: 30 * 24 * 3600 });
  return fresh;
}

// The host's sign-in. This is a stand-in for your own sign-in: one shared
// passcode, checked on the server, and a signed cookie that lasts 12 hours.

/** Checks the passcode and, when it is right, sets the host's cookie. */
export function signInHost(event: H3Event, passcode: unknown): boolean {
  if (typeof passcode !== 'string' || !same(passcode, hostPasscode())) return false;
  setCookie(event, HOST_COOKIE, hostCookie(apiSecret(), hostPasscode()), {
    httpOnly: true,
    sameSite: 'strict',
    secure: !import.meta.dev,
    path: '/',
    maxAge: HOST_SESSION_SECONDS,
  });
  return true;
}

export function signOutHost(event: H3Event): void {
  deleteCookie(event, HOST_COOKIE, { path: '/' });
}

/** Throws 401 unless the request carries a valid host cookie. */
export function requireHost(event: H3Event): void {
  if (!isHostCookie(apiSecret(), hostPasscode(), getCookie(event, HOST_COOKIE))) throw new HttpAnswer(401, 'sign in as the host');
}

/**
 * The client's IP address as the hosting platform reports it, or "" when the
 * application runs without a proxy in front (on your computer). Behind your
 * own proxy, make sure it sets X-Forwarded-For and that clients cannot.
 */
export function clientIp(event: H3Event): string {
  const ip = getRequestIP(event, { xForwardedFor: true }) ?? '';
  // On your computer everyone shares the loopback address, so it says
  // nothing about who they are.
  return isLoopback(ip) ? '' : ip;
}

/**
 * Throws 429 when the client is over the limit for this kind of request.
 * Viewers behind one network share an IP address, so the per-IP limit is
 * higher than the per-viewer one.
 */
export async function limit(event: H3Event, id: string, kind: string, max: number, windowSeconds: number): Promise<void> {
  const store = useStore();
  const ip = clientIp(event);
  const ok = (await store.hit(`${kind}:id:${id}`, max, windowSeconds)) && (!ip || (await store.hit(`${kind}:ip:${ip}`, max * 20, windowSeconds)));
  if (!ok) throw new HttpAnswer(429, 'too many requests, slow down');
}

/** The viewer's id, or 404 when this browser has not joined yet. */
export function joinedViewer(event: H3Event): string {
  const id = viewerId(event, false);
  if (!id) throw new HttpAnswer(404, 'join first');
  return id;
}

/** The "viewer" field of the host's request, checked. */
export async function viewerField(event: H3Event): Promise<string> {
  const viewer = (await jsonBody(event)).viewer;
  if (!isViewerId(viewer)) throw new HttpAnswer(400, 'viewer is required');
  return viewer;
}

/** Reads a JSON body, or {} when there is none or it is not JSON. */
export async function jsonBody(event: H3Event): Promise<Record<string, unknown>> {
  const value: unknown = await readBody(event).catch(() => null);
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

/** An answer with a status and { error }, thrown from inside a handler. */
export class HttpAnswer extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Defines an API route that answers JSON { error } for HttpAnswer and for a
 * missing setting, and is never cached. A handler that returns nothing
 * answers 204.
 */
export function defineLiveStageHandler<T>(run: (event: H3Event) => Promise<T>) {
  return defineEventHandler(async (event) => {
    setHeader(event, 'cache-control', 'no-store');
    try {
      const result = await run(event);
      if (result === undefined) setResponseStatus(event, 204);
      return result ?? null;
    } catch (err) {
      if (err instanceof HttpAnswer) {
        setResponseStatus(event, err.status);
        return { error: err.message };
      }
      if (err instanceof ConfigError) {
        console.error(err.message);
        setResponseStatus(event, 500);
        return { error: err.message };
      }
      throw err;
    }
  });
}
