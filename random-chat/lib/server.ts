// Shared by the Route Handlers. Server-side only.
import { createHmac } from 'node:crypto';
import { cookies } from 'next/headers';
import { AccessToken, PurpleumeClient } from '@purpleume/server';
import { Redis } from '@upstash/redis';

import { isLoopback } from './ip';
import { MemoryStore } from './memory-store';
import { RedisStore } from './redis-store';
import type { Store } from './store';

export class ConfigError extends Error {}

function apiSecret(): string {
  const secret = process.env.PURPLEUME_API_SECRET;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return secret;
}

let tokens: AccessToken | undefined;
let client: PurpleumeClient | undefined;

/** Signs connection tokens locally, without a request to purpleUMe. */
export function accessToken(): AccessToken {
  return (tokens ??= new AccessToken({ apiSecret: apiSecret() }));
}

/** The REST API: removing a participant who was reported. */
export function purpleume(): PurpleumeClient {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}

// The Upstash integration on Vercel sets KV_REST_API_*; a database created on
// upstash.com gives UPSTASH_REDIS_REST_*. Either works.
const redisUrl = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

// Kept on globalThis so that the development server's reloads keep one queue.
const g = globalThis as typeof globalThis & { randomChatStore?: Store };

export function store(): Store {
  if (g.randomChatStore) return g.randomChatStore;
  if (redisUrl && redisToken) {
    g.randomChatStore = new RedisStore(new Redis({ url: redisUrl, token: redisToken }));
  } else if (process.env.VERCEL) {
    // Each request can run in a different instance on Vercel: a queue in
    // memory would pair almost nobody.
    throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  } else {
    g.randomChatStore = new MemoryStore();
  }
  return g.randomChatStore;
}

const COOKIE = 'random-chat-id';

/**
 * The visitor's identity, made from a random id in a cookie on the first visit.
 * People are anonymous here, so this is all the server knows about them.
 *
 * The identity is not the cookie value itself: the other person in the call
 * sees the identity, and with the cookie value they could act as this visitor
 * (leave their match, report as them). The identity is an HMAC of the cookie
 * value, so it cannot be turned back into the cookie.
 */
export async function visitorId(create: boolean): Promise<string | null> {
  const jar = await cookies();
  const id = jar.get(COOKIE)?.value;
  if (id && /^u-[0-9a-f-]{36}$/.test(id)) return identityOf(id);
  if (!create) return null;
  const fresh = `u-${crypto.randomUUID()}`;
  jar.set(COOKIE, fresh, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 30 * 24 * 3600,
  });
  return identityOf(fresh);
}

/** The identity shown in the room for a cookie value. */
export function identityOf(cookieValue: string): string {
  const mac = createHmac('sha256', apiSecret()).update(`random-chat identity
${cookieValue}`).digest('hex');
  return `v-${mac.slice(0, 32)}`;
}

/**
 * The client's IP address as the hosting platform reports it, or "" when the
 * application runs without a proxy in front (on your computer). Behind your
 * own proxy, make sure it sets X-Forwarded-For and that clients cannot.
 */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  const ip = forwarded ? forwarded.split(',')[0].trim() : (request.headers.get('x-real-ip')?.trim() ?? '');
  // Next.js itself sets X-Forwarded-For to the loopback address on your
  // computer: everyone there shares it, so it says nothing about who they are.
  return isLoopback(ip) ? '' : ip;
}


/** Answers 429 when the client is over the limit for this kind of request. */
export async function limited(request: Request, id: string, kind: string, limit: number, windowSeconds: number): Promise<Response | null> {
  const ip = clientIp(request);
  const ok = (await store().hit(`${kind}:id:${id}`, limit, windowSeconds)) && (!ip || (await store().hit(`${kind}:ip:${ip}`, limit * 4, windowSeconds)));
  return ok ? null : json({ error: 'too many requests, slow down' }, 429);
}

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

// purpleume:excerpt start
/** A connection token for one match: the room and the identity come from the server. */
export function mint(room: string, identity: string): string {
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
// purpleume:excerpt end

/** Turns a missing setting into a 500 that says what to do. */
export async function handle(run: () => Promise<Response>): Promise<Response> {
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
