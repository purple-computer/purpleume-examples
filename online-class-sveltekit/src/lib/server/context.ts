// Shared by the form actions and the API routes: the settings from
// $app/env/private, the store, the session cookie and the request limits.
// Server code only: SvelteKit refuses to bundle $lib/server into the browser.
import { AccessToken, PurpleumeClient } from '@purpleume/server';
import { error, type Cookies } from '@sveltejs/kit';
import { Redis } from '@upstash/redis';
import {
  KV_REST_API_TOKEN,
  KV_REST_API_URL,
  PURPLEUME_API_SECRET,
  TEACHER_PASSCODE,
  UPSTASH_REDIS_REST_TOKEN,
  UPSTASH_REDIS_REST_URL,
} from '$app/env/private';

import { isLoopback } from './ip.ts';
import { MemoryStore } from './memory-store.ts';
import { MIN_PASSCODE_LENGTH, passcodeMatches } from './passcode.ts';
import { RedisStore } from './redis-store.ts';
import { CLASS_SECONDS, type Session, type Store } from './store.ts';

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
  if (!PURPLEUME_API_SECRET) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return PURPLEUME_API_SECRET;
}

/** Checks the passcode the teacher typed. It stands in for your sign-in. */
export function teacherPasscodeMatches(given: unknown): boolean {
  const expected = TEACHER_PASSCODE ?? '';
  if (expected.length < MIN_PASSCODE_LENGTH) throw new ConfigError(`Set TEACHER_PASSCODE to at least ${MIN_PASSCODE_LENGTH} characters (see .env.example).`);
  return passcodeMatches(given, expected);
}

let tokens: { secret: string; value: AccessToken } | undefined;
let client: { secret: string; value: PurpleumeClient } | undefined;

/** Signs connection tokens locally, without a request to purpleUMe. */
export function accessToken(): AccessToken {
  const secret = apiSecret();
  if (tokens?.secret !== secret) tokens = { secret, value: new AccessToken({ apiSecret: secret }) };
  return tokens.value;
}

/** The REST API: messages from the server, muting a student, closing the room. */
export function purpleume(): PurpleumeClient {
  const secret = apiSecret();
  if (client?.secret !== secret) client = { secret, value: new PurpleumeClient({ apiSecret: secret }) };
  return client.value;
}

// Kept on globalThis so that the development server's reloads keep one store.
const g = globalThis as typeof globalThis & { onlineClassStore?: Store };

export function store(): Store {
  if (g.onlineClassStore) return g.onlineClassStore;
  const url = UPSTASH_REDIS_REST_URL || KV_REST_API_URL;
  const token = UPSTASH_REDIS_REST_TOKEN || KV_REST_API_TOKEN;
  if (url && token) {
    g.onlineClassStore = new RedisStore(new Redis({ url, token }));
  } else if (process.env.VERCEL) {
    // Each request can run in a different instance on Vercel: classes kept in
    // memory would be found by almost nobody.
    throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  } else {
    g.onlineClassStore = new MemoryStore();
  }
  return g.onlineClassStore;
}

const COOKIE = 'online-class-session';

/** The random id in the session cookie, or null. It is never shown to anyone else. */
export function sessionId(cookies: Cookies): string | null {
  const id = cookies.get(COOKIE);
  return id && /^[0-9a-f-]{36}$/.test(id) ? id : null;
}

/** The session behind the visitor's cookie, or null. */
export async function currentSession(cookies: Cookies): Promise<Session | null> {
  const id = sessionId(cookies);
  return id ? store().getSession(id) : null;
}

/** Starts a new session for the visitor: a new random cookie, whatever they had before. */
export async function startSession(cookies: Cookies, session: Session): Promise<void> {
  const id = crypto.randomUUID();
  await store().setSession(id, session);
  cookies.set(COOKIE, id, { path: '/', httpOnly: true, sameSite: 'lax', maxAge: CLASS_SECONDS });
}

export async function endSession(cookies: Cookies): Promise<void> {
  const id = sessionId(cookies);
  if (id) await store().deleteSession(id);
  cookies.delete(COOKIE, { path: '/' });
}

/** What the request limits need from a SvelteKit request event. */
export type RequestInfo = { request: Request; getClientAddress: () => string };

/**
 * The client's IP address as the hosting platform reports it in
 * X-Forwarded-For, or "" when the application runs without a proxy in front
 * (on your computer). Behind your own proxy, make sure it sets that header and
 * that clients cannot.
 */
export function clientIp({ request, getClientAddress }: RequestInfo): string {
  let ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? '';
  if (!ip) {
    try {
      ip = getClientAddress();
    } catch {
      ip = '';
    }
  }
  // On your computer everyone shares the loopback address, so it says
  // nothing about who they are.
  return isLoopback(ip) ? '' : ip;
}

/**
 * Throws 429 when the client is over the limit for this kind of request:
 * `max` per session (when there is one) and four times that per IP address.
 * Without a session the IP address is all there is, so it gets `max` alone.
 */
export async function limit(event: RequestInfo, who: string | null, kind: string, max: number, windowSeconds: number): Promise<void> {
  const s = store();
  const ip = clientIp(event);
  let ok = true;
  if (who) ok = await s.hit(`${kind}:id:${who}`, max, windowSeconds);
  if (ok && ip) ok = await s.hit(`${kind}:ip:${ip}`, who ? max * 4 : max, windowSeconds);
  // Without an IP address (your computer, or your own server without a proxy)
  // requests without a session share one counter.
  if (ok && !ip && !who) ok = await s.hit(`${kind}:anonymous`, max, windowSeconds);
  if (!ok) throw new HttpAnswer(429, 'too many requests, slow down');
}

/** The JSON body as an object, or {} when it is not one. */
export async function readJson(request: Request): Promise<Record<string, unknown>> {
  const value: unknown = await request.json().catch(() => null);
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

/**
 * Runs an API route: HttpAnswer and a missing setting become JSON { error }
 * with their status, and nothing is cached.
 */
export async function answer(run: () => Promise<unknown>): Promise<Response> {
  const headers = { 'cache-control': 'no-store' };
  try {
    const body = await run();
    return body === null ? new Response(null, { status: 204, headers }) : Response.json(body, { headers });
  } catch (err) {
    if (err instanceof HttpAnswer) return Response.json({ error: err.message }, { status: err.status, headers });
    if (err instanceof ConfigError) {
      console.error(err.message);
      return Response.json({ error: err.message }, { status: 500, headers });
    }
    throw err;
  }
}

/** For pages and form actions: a missing setting is a 500 that says what to set. */
export async function settings<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ConfigError) error(500, err.message);
    throw err;
  }
}
