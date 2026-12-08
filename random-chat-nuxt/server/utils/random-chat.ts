// Shared by the API routes in server/api. Server-side only: Nuxt auto-imports
// these into server code, never into the page.
import { AccessToken, PurpleumeClient } from '@purpleume/server';
import { Redis } from '@upstash/redis';
import type { H3Event } from 'h3';

import { identityOf, isVisitorCookie, newVisitorCookie, VISITOR_COOKIE } from '../lib/identity';
import { isLoopback } from '../lib/ip';
import { MemoryStore } from '../lib/memory-store';
import { RedisStore } from '../lib/redis-store';
import type { Store } from '../lib/store';
import { mintCallToken } from '../lib/tokens';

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

/** The REST API: removing a participant who was reported or flagged. */
export function usePurpleume(): PurpleumeClient {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}

/** A token for one room and one identity, signed locally without a request to purpleUMe. */
export function mint(room: string, identity: string): string {
  tokens ??= new AccessToken({ apiSecret: apiSecret() });
  return mintCallToken(tokens, room, identity);
}

// Kept on globalThis so that the development server's reloads keep one queue.
const g = globalThis as typeof globalThis & { randomChatStore?: Store };

export function useStore(): Store {
  if (g.randomChatStore) return g.randomChatStore;
  const { redisUrl, redisToken } = settings();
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

/**
 * The visitor's identity, made from a random id in a cookie on the first
 * visit. People are anonymous here, so this is all the server knows about
 * them. With create false, a visitor without the cookie gets null.
 */
export function visitorId(event: H3Event, create: boolean): string | null {
  const value = getCookie(event, VISITOR_COOKIE);
  if (isVisitorCookie(value)) return identityOf(apiSecret(), value);
  if (!create) return null;
  const fresh = newVisitorCookie();
  setCookie(event, VISITOR_COOKIE, fresh, {
    httpOnly: true,
    sameSite: 'lax',
    secure: !import.meta.dev,
    path: '/',
    maxAge: 30 * 24 * 3600,
  });
  return identityOf(apiSecret(), fresh);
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

/** Throws 429 when the client is over the limit for this kind of request. */
export async function limit(event: H3Event, id: string, kind: string, max: number, windowSeconds: number): Promise<void> {
  const store = useStore();
  const ip = clientIp(event);
  const ok = (await store.hit(`${kind}:id:${id}`, max, windowSeconds)) && (!ip || (await store.hit(`${kind}:ip:${ip}`, max * 4, windowSeconds)));
  if (!ok) throw new HttpAnswer(429, 'too many requests, slow down');
}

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

/**
 * Defines an API route that answers JSON { error } for HttpAnswer and for a
 * missing setting, and is never cached.
 */
export function defineRandomChatHandler<T>(run: (event: H3Event) => Promise<T>) {
  return defineEventHandler(async (event) => {
    setHeader(event, 'cache-control', 'no-store');
    try {
      return await run(event);
    } catch (err) {
      if (err instanceof HttpAnswer) {
        setResponseStatus(event, err.status);
        return err.body;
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
