// Shared by the server routes. Server-side only: Nuxt auto-imports these into
// server code, never into the page.
import { AccessToken, PurpleumeClient } from '@purpleume/server';
import type { H3Event } from 'h3';

import { MemoryKv, RedisKv, type Kv } from '../lib/kv';
import { COOKIE, readValue, SESSION_SECONDS, sessionValue, type Session } from '../lib/session';
import type { Answer, Rest } from '../lib/webinar';

/** A setting is missing: answered as a 500 that says what to do. */
export class ConfigError extends Error {}

/**
 * The private runtime config (nuxt.config.ts), never sent to the page. Each
 * value also comes from the name the other examples and the hosting platforms
 * use: PURPLEUME_API_SECRET and so on, and UPSTASH_REDIS_REST_* or the
 * KV_REST_API_* that the Upstash integration on Vercel sets.
 */
export function webinarSettings() {
  const config = useRuntimeConfig();
  const env = process.env;
  return {
    apiSecret: config.purpleumeApiSecret || env.PURPLEUME_API_SECRET || '',
    webhookSecret: config.purpleumeWebhookSecret || env.PURPLEUME_WEBHOOK_SECRET || '',
    presenterPasscode: config.presenterPasscode || env.PRESENTER_PASSCODE || '',
    // One room per deployment. Set WEBINAR_ROOM to run another webinar.
    room: config.webinarRoom || env.WEBINAR_ROOM || 'webinar',
    redisUrl: config.upstashRedisRestUrl || env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL || '',
    redisToken: config.upstashRedisRestToken || env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN || '',
  };
}

export function apiSecret(): string {
  const secret = webinarSettings().apiSecret;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return secret;
}

let tokens: AccessToken | undefined;
/** Signs connection tokens locally, without a request to purpleUMe. */
export function useAccessToken(): AccessToken {
  return (tokens ??= new AccessToken({ apiSecret: apiSecret() }));
}

let client: Rest | undefined;
/** The REST API: messages from the server to everyone in the room. */
export function useRest(): Rest {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}

// Kept on globalThis so that the development server's reloads keep one store.
const g = globalThis as typeof globalThis & { webinarKv?: Kv };

export function useKv(): Kv {
  if (g.webinarKv) return g.webinarKv;
  const { redisUrl, redisToken } = webinarSettings();
  if (redisUrl && redisToken) g.webinarKv = new RedisKv(redisUrl, redisToken, 'webinar:');
  else if (process.env.VERCEL) throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  else g.webinarKv = new MemoryKv();
  return g.webinarKv;
}

/** The visitor's session from the signed cookie, or null. */
export function sessionOf(event: H3Event): Session | null {
  return readValue(apiSecret(), getCookie(event, COOKIE));
}

export function startSession(event: H3Event, session: Session): void {
  setCookie(event, COOKIE, sessionValue(apiSecret(), session), {
    httpOnly: true,
    sameSite: 'lax',
    secure: !import.meta.dev,
    path: '/',
    maxAge: SESSION_SECONDS,
  });
}

/**
 * The client's address as the hosting platform reports it. getRequestIP with
 * xForwardedFor: the platform's proxy (Vercel, Render) puts the client first.
 */
export function clientIp(event: H3Event): string {
  return getRequestIP(event, { xForwardedFor: true }) ?? '';
}

/**
 * Defines a route that answers what `run` decided, a missing setting as a
 * 500 that says what to set, and is never cached. With `session: true` a
 * visitor without a session gets 401.
 */
export function defineWebinarHandler(run: (event: H3Event, session: Session | null) => Promise<Answer>, opts: { session: boolean } = { session: true }) {
  return defineEventHandler(async (event) => {
    setResponseHeader(event, 'cache-control', 'no-store');
    try {
      const session = opts.session ? sessionOf(event) : null;
      if (opts.session && !session) {
        setResponseStatus(event, 401);
        return { error: 'join first' };
      }
      const answer = await run(event, session);
      setResponseStatus(event, answer.status);
      return answer.body;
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
