// Shared by the +server.ts routes in src/routes/api. Server-side only: it is
// under src/lib/server, which SvelteKit never bundles into the page.
import { json, type RequestEvent } from '@sveltejs/kit';
import { dev } from '$app/env';
import * as env from '$app/env/private';
import { AccessToken, PurpleumeClient } from '@purpleume/server';
import { Redis } from '@upstash/redis';

import { identityOf, isVisitorCookie, newVisitorCookie, VISITOR_COOKIE } from './identity.ts';
import { isLoopback } from './ip.ts';
import { MemoryStore } from './memory-store.ts';
import { RedisStore } from './redis-store.ts';
import type { Store } from './store.ts';
import { mintCallToken } from './tokens.ts';

/** A setting is missing: answered as a 500 that says what to do. */
export class ConfigError extends Error {}

/** An answer with a status and { error }, thrown from inside a handler. */
export class HttpAnswer extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly body: Record<string, unknown> = { error: message },
  ) {
    super(message);
  }
}

export function apiSecret(): string {
  const secret = env.PURPLEUME_API_SECRET;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return secret;
}

/** The webhook signing secret, or "" when webhooks are not set up. */
export function webhookSecret(): string {
  return env.PURPLEUME_WEBHOOK_SECRET ?? '';
}

let tokens: AccessToken | undefined;
let client: PurpleumeClient | undefined;

/** The REST API: removing a participant who was reported or flagged. */
export function purpleume(): PurpleumeClient {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}

/** A token for one room and one identity, signed locally without a request to purpleUMe. */
export function mint(room: string, identity: string): string {
  tokens ??= new AccessToken({ apiSecret: apiSecret() });
  return mintCallToken(tokens, room, identity);
}

// Kept on globalThis so that the development server's reloads keep one queue.
const g = globalThis as typeof globalThis & { randomChatStore?: Store };

export function store(): Store {
  if (g.randomChatStore) return g.randomChatStore;
  const url = env.UPSTASH_REDIS_REST_URL ?? env.KV_REST_API_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN ?? env.KV_REST_API_TOKEN;
  if (url && token) {
    g.randomChatStore = new RedisStore(new Redis({ url, token }));
  } else if (env.VERCEL) {
    // Each request can run in a different instance on Vercel: a queue in
    // memory would pair almost nobody.
    throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  } else {
    g.randomChatStore = new MemoryStore();
  }
  return g.randomChatStore;
}

/**
 * The visitor's identity, made from a random id in a cookie on the first
 * visit. People are anonymous here, so this is all the server knows about
 * them. With create false, a visitor without the cookie gets null.
 */
export function visitorId(event: RequestEvent, create: boolean): string | null {
  const value = event.cookies.get(VISITOR_COOKIE);
  if (isVisitorCookie(value)) return identityOf(apiSecret(), value);
  if (!create) return null;
  const fresh = newVisitorCookie();
  event.cookies.set(VISITOR_COOKIE, fresh, { httpOnly: true, sameSite: 'lax', secure: !dev, path: '/', maxAge: 30 * 24 * 3600 });
  return identityOf(apiSecret(), fresh);
}

/**
 * The client's IP address, or "" on your computer, where everyone shares the
 * loopback address. Vercel fills in getClientAddress(); behind your own
 * proxy, set ADDRESS_HEADER for adapter-node (render.yaml does).
 */
export function clientIp(event: RequestEvent): string {
  let ip = '';
  try {
    ip = event.getClientAddress();
  } catch {
    // Some hosts cannot tell.
  }
  return isLoopback(ip) ? '' : ip;
}

/** Throws 429 when the client is over the limit for this kind of request. */
export async function limit(event: RequestEvent, id: string, kind: string, max: number, windowSeconds: number): Promise<void> {
  const s = store();
  const ip = clientIp(event);
  const ok = (await s.hit(`${kind}:id:${id}`, max, windowSeconds)) && (!ip || (await s.hit(`${kind}:ip:${ip}`, max * 4, windowSeconds)));
  if (!ok) throw new HttpAnswer(429, 'too many requests, slow down');
}

/**
 * Runs a route: JSON { error } for HttpAnswer and for a missing setting, and
 * never cached. `run` answers a body, or null for 204.
 */
export async function answer(run: () => Promise<Record<string, unknown> | null>): Promise<Response> {
  const headers = { 'cache-control': 'no-store' };
  try {
    const body = await run();
    return body === null ? new Response(null, { status: 204, headers }) : json(body, { headers });
  } catch (err) {
    if (err instanceof HttpAnswer) return json(err.body, { status: err.status, headers });
    if (err instanceof ConfigError) {
      console.error(err.message);
      return json({ error: err.message }, { status: 500, headers });
    }
    throw err;
  }
}
