// Shared by the API routes in server/api. Server-side only: Nuxt auto-imports
// these into server code, never into the page.
import { AccessToken, PurpleumeClient } from '@purpleume/server';
import { Redis } from '@upstash/redis';
import type { H3Event } from 'h3';

import { MemoryKv, RedisKv, type Kv } from '../lib/kv';
import { COOKIE, SESSION_SECONDS, seal, unseal } from '../lib/session';
import type { Session } from '../lib/shop';
import type { Rest, Show } from '../lib/show';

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
    hostPasscode: config.hostPasscode || env.HOST_PASSCODE || '',
    room: config.showRoom || env.SHOW_ROOM || 'live-shop',
    currency: (config.currency || env.CURRENCY || 'usd').toLowerCase(),
    redisUrl: config.upstashRedisRestUrl || env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL || '',
    redisToken: config.upstashRedisRestToken || env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN || '',
  };
}

export function apiSecret(): string {
  const secret = settings().apiSecret;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return secret;
}

/** The host passcode, or "" (nobody can host) when it is missing or shorter than 12 characters. */
export function hostPasscode(): string {
  const passcode = settings().hostPasscode;
  if (passcode.length < 12) {
    console.error('Set HOST_PASSCODE to at least 12 characters (see .env.example).');
    return '';
  }
  return passcode;
}

let signer: { secret: string; tokens: AccessToken } | undefined;
/** Signs tokens locally, with a key derived from the secret: no request to purpleUMe. */
export function useAccessToken(): AccessToken {
  const secret = apiSecret();
  if (signer?.secret !== secret) signer = { secret, tokens: new AccessToken({ apiSecret: secret }) };
  return signer.tokens;
}

let client: { secret: string; rest: Rest } | undefined;
/** The REST API: sending the product card to the room. */
export function usePurpleume(): Rest {
  const secret = apiSecret();
  if (client?.secret !== secret) client = { secret, rest: new PurpleumeClient({ apiSecret: secret }) };
  return client.rest;
}

// Kept on globalThis so that the development server's reloads keep one store.
const g = globalThis as typeof globalThis & { liveCommerceKv?: Kv };

export function useStore(): Kv {
  if (g.liveCommerceKv) return g.liveCommerceKv;
  const { redisUrl, redisToken } = settings();
  if (redisUrl && redisToken) {
    g.liveCommerceKv = new RedisKv(new Redis({ url: redisUrl, token: redisToken }), 'live-commerce:');
  } else if (process.env.VERCEL) {
    // Each request can run in a different instance on Vercel: stock kept in
    // memory would be counted separately in each.
    throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  } else {
    g.liveCommerceKv = new MemoryKv();
  }
  return g.liveCommerceKv;
}

/** The show: its room, its store, the REST client and the currency. */
export function useShow(): Show {
  const { room, currency } = settings();
  return { store: useStore(), rest: usePurpleume(), room, currency };
}

/** The session in the request's cookie, or null. */
export function sessionOf(event: H3Event): Session | null {
  return unseal<Session>(apiSecret(), getCookie(event, COOKIE));
}

export function setSession(event: H3Event, session: Session): void {
  setCookie(event, COOKIE, seal(apiSecret(), session), {
    httpOnly: true,
    sameSite: 'lax',
    secure: !import.meta.dev,
    path: '/',
    maxAge: SESSION_SECONDS,
  });
}

/**
 * The client's address as the hosting platform reports it ("" on your
 * computer). Behind your own proxy, make sure it sets X-Forwarded-For and
 * that clients cannot.
 */
export function clientIp(event: H3Event): string {
  return getRequestHeader(event, 'x-forwarded-for')?.split(',')[0]?.trim() ?? '';
}

/** The productId of a JSON body, or "". */
export async function productIdOf(event: H3Event): Promise<string> {
  const body = await readBody<{ productId?: unknown }>(event).catch(() => null);
  return typeof body?.productId === 'string' ? body.productId : '';
}

/** An API route that answers JSON { error } for a missing setting, and is never cached. */
export function defineShopHandler<T>(run: (event: H3Event) => Promise<T> | T) {
  return defineEventHandler(async (event) => {
    setResponseHeader(event, 'cache-control', 'no-store');
    try {
      return await run(event);
    } catch (err) {
      if (err instanceof ConfigError) {
        console.error(err.message);
        setResponseStatus(event, 500);
        return { error: err.message };
      }
      throw err;
    }
  });
}

/** Sets the status of an { status, body } answer and returns the body. */
export function answer<B>(event: H3Event, a: { status: number; body: B }): B {
  setResponseStatus(event, a.status);
  return a.body;
}
