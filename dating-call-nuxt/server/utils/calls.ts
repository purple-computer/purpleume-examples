// Shared by the API routes in server/api. Server-side only: Nuxt auto-imports
// these into server code, never into the page.
import { AccessToken, PurpleumeClient } from '@purpleume/server';
import { Redis } from '@upstash/redis';
import type { H3Event } from 'h3';

import { isLoopback } from '../lib/ip';
import { MemoryStore } from '../lib/memory-store';
import { RedisStore } from '../lib/redis-store';
import { getUser } from '../lib/session';
import { DEFAULT_PREFIX, isCallId } from '../lib/store';
import type { Store } from '../lib/store';
import { mintCallToken } from '../lib/tokens';
import type { User } from '../lib/users';

/** A setting is missing: answered as a 500 that says what to do. */
export class ConfigError extends Error {}

/**
 * The private runtime config (nuxt.config.ts), never sent to the page. Each
 * value also comes from the name the other examples and the hosting platforms
 * use: PURPLEUME_API_SECRET, and UPSTASH_REDIS_REST_* or the KV_REST_API_* that
 * the Upstash integration on Vercel sets.
 */
function settings() {
  const config = useRuntimeConfig();
  const env = process.env;
  return {
    apiSecret: config.purpleumeApiSecret || env.PURPLEUME_API_SECRET || '',
    webhookSecret: config.purpleumeWebhookSecret || env.PURPLEUME_WEBHOOK_SECRET || '',
    redisUrl: config.upstashRedisRestUrl || env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL || '',
    redisToken: config.upstashRedisRestToken || env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN || '',
    roomPrefix: config.roomPrefix || env.ROOM_PREFIX || DEFAULT_PREFIX,
  };
}

export function apiSecret(): string {
  const secret = settings().apiSecret;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return secret;
}

/** The webhook signing secret, or "" when webhooks are not set up. */
export function webhookSecret(): string {
  return settings().webhookSecret;
}

let tokens: AccessToken | undefined;
let client: PurpleumeClient | undefined;

/** The REST API: removing a participant, closing a room. */
export function usePurpleume(): PurpleumeClient {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}

/** A token for the room of one call, signed locally without a request to purpleUMe. */
export function mint(room: string, user: User): string {
  tokens ??= new AccessToken({ apiSecret: apiSecret() });
  return mintCallToken(tokens, room, user);
}

// Kept on globalThis so that the development server's reloads keep one store.
const g = globalThis as typeof globalThis & { datingCallStore?: Store };

export function useStore(): Store {
  if (g.datingCallStore) return g.datingCallStore;
  const { redisUrl, redisToken, roomPrefix } = settings();
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(roomPrefix)) throw new ConfigError('ROOM_PREFIX may hold only lowercase letters, digits and hyphens.');
  if (redisUrl && redisToken) {
    g.datingCallStore = new RedisStore(new Redis({ url: redisUrl, token: redisToken }), roomPrefix);
  } else if (process.env.VERCEL) {
    // Each request can run in a different instance on Vercel: calls kept in
    // memory would not reach the other person.
    throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  } else {
    g.datingCallStore = new MemoryStore(Date.now, roomPrefix);
  }
  return g.datingCallStore;
}

/** The signed-in user, or a 401 answer. */
export function requireUser(event: H3Event): User {
  const user = getUser(event);
  if (!user) throw new HttpAnswer(401, 'not signed in');
  return user;
}

/** Reads `{ "id": "call-..." }` from the request body, or answers 404. */
export async function readCallId(event: H3Event): Promise<string> {
  const body = await readBody(event).catch(() => null);
  const id = body && typeof body === 'object' ? (body as { id?: unknown }).id : undefined;
  if (!isCallId(id)) throw new HttpAnswer(404, 'no such call');
  return id;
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

/** Throws 429 when the user or their IP address is over the limit for this kind of request. */
export async function limit(event: H3Event, userId: string, kind: string, max: number, windowSeconds: number): Promise<void> {
  const store = useStore();
  const ip = clientIp(event);
  const ok = (await store.hit(`${kind}:id:${userId}`, max, windowSeconds)) && (!ip || (await store.hit(`${kind}:ip:${ip}`, max * 4, windowSeconds)));
  if (!ok) throw new HttpAnswer(429, 'too many requests, slow down');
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
 * missing setting, and is never cached.
 */
export function defineCallHandler<T>(run: (event: H3Event) => Promise<T>) {
  return defineEventHandler(async (event) => {
    setHeader(event, 'cache-control', 'no-store');
    try {
      return await run(event);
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
