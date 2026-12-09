// Shared by the Route Handlers. Server-side only.
import { createHmac } from 'node:crypto';
import { Redis } from '@upstash/redis';

import { ConfigError } from './errors';
import { isLoopback } from './ip';
import { MemoryStore } from './memory-store';
import { nicknameOf } from './nickname';
import { accessToken } from './purpleume';
import { RedisStore } from './redis-store';
import type { Store } from './store';

export { ConfigError };

function apiSecret(): string {
  const secret = process.env.PURPLEUME_API_SECRET;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return secret;
}

// Kept on globalThis so that the development server's reloads keep one queue.
const g = globalThis as typeof globalThis & { randomVoiceStore?: Store };

export function store(): Store {
  if (g.randomVoiceStore) return g.randomVoiceStore;
  // The Upstash integration on Vercel sets KV_REST_API_*; a database created
  // on upstash.com gives UPSTASH_REDIS_REST_*. Either works.
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) {
    g.randomVoiceStore = new RedisStore(new Redis({ url, token }));
  } else if (process.env.VERCEL) {
    // Each request can run in a different instance on Vercel: a queue in
    // memory would pair almost nobody.
    throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  } else {
    g.randomVoiceStore = new MemoryStore();
  }
  return g.randomVoiceStore;
}

/** For the tests. */
export function setStore(s: Store): void {
  g.randomVoiceStore = s;
}

export const COOKIE = 'random-voice-device';

/**
 * The visitor, from an anonymous device id in an HttpOnly cookie. Bans are
 * keyed on it, not on the nickname, which changes with every call. With
 * `create`, a visitor without the cookie gets one: send `setCookie` back.
 *
 * The identity in the room is an HMAC of the device id, not the id itself:
 * the other person sees the identity, and the cookie value would let them act
 * as this visitor.
 */
export function visitor(request: Request, create: boolean): { id: string; setCookie?: string } | null {
  const value = (request.headers.get('cookie') ?? '')
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  if (value && /^d-[0-9a-f-]{36}$/.test(value)) return { id: identityOf(value) };
  if (!create) return null;
  const fresh = `d-${crypto.randomUUID()}`;
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return { id: identityOf(fresh), setCookie: `${COOKIE}=${fresh}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30 * 24 * 3600}${secure}` };
}

/** The identity shown in the room for a device id. */
export function identityOf(deviceId: string): string {
  const mac = createHmac('sha256', apiSecret()).update(`random-voice-chat identity\n${deviceId}`).digest('hex');
  return `v-${mac.slice(0, 32)}`;
}

/**
 * The client's IP address as the hosting platform reports it, or "" when the
 * application runs without a proxy in front (on your computer).
 */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  const ip = forwarded ? forwarded.split(',')[0].trim() : (request.headers.get('x-real-ip')?.trim() ?? '');
  return isLoopback(ip) ? '' : ip;
}

/** Answers 429 when the client is over the limit for this kind of request. */
export async function limited(request: Request, id: string, kind: string, limit: number, windowSeconds: number): Promise<Response | null> {
  const ip = clientIp(request);
  const ok = (await store().hit(`${kind}:id:${id}`, limit, windowSeconds)) && (!ip || (await store().hit(`${kind}:ip:${ip}`, limit * 4, windowSeconds)));
  return ok ? null : json({ error: 'too many requests, slow down' }, 429);
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } });
}

// purpleume:excerpt start
/** A voice-only token for one match: the room and the identity come from the server. */
export function mint(room: string, identity: string): { token: string; nickname: string; colour: string } {
  const { name, colour } = nicknameOf(identity, room);
  const token = accessToken().mint({
    room,
    identity,
    // The only thing the other person learns about you.
    name,
    metadata: JSON.stringify({ colour }),
    ttl: 600, // seconds to join; people already in the call stay connected
    // An audio room: video is refused by the server, whatever a page tries,
    // and the minutes are priced as audio.
    maxResolution: 'audio',
    // Written out: a token without grants allows everything.
    grants: { publish: true, subscribe: true, sources: ['microphone'] },
  });
  return { token, nickname: name, colour };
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
