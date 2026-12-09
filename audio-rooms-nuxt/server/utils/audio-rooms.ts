// Shared by the API routes in server/api. Server-side only: Nuxt auto-imports
// these into server code, never into the page.
import { AccessToken, PurpleumeClient } from '@purpleume/server';
import { Redis } from '@upstash/redis';
import type { H3Event } from 'h3';

import { cleanName, ID_COOKIE, identityOf, isIdCookie, NAME_COOKIE, newIdCookie } from '../lib/identity';
import { isLoopback } from '../lib/ip';
import { MemoryStore } from '../lib/memory-store';
import { RedisStore } from '../lib/redis-store';
import { isRoomId } from '../lib/store';
import type { AudioRoom, Role, Store } from '../lib/store';
import { mintRoomToken } from '../lib/tokens';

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
    redisUrl: config.upstashRedisRestUrl || env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL || '',
    redisToken: config.upstashRedisRestToken || env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN || '',
  };
}

export function apiSecret(): string {
  const secret = settings().apiSecret;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return secret;
}

let tokens: AccessToken | undefined;
let client: PurpleumeClient | undefined;

/** The REST API: messages from the server, mute, remove, close. */
export function usePurpleume(): PurpleumeClient {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}

/** A token for one room and one person, signed locally without a request to purpleUMe. */
export function mint(room: AudioRoom, identity: string, name: string, role: Role): string {
  tokens ??= new AccessToken({ apiSecret: apiSecret() });
  return mintRoomToken(tokens, room.id, identity, name, role);
}

// Kept on globalThis so that the development server's reloads keep one store.
const g = globalThis as typeof globalThis & { audioRoomsStore?: Store };

export function useStore(): Store {
  if (g.audioRoomsStore) return g.audioRoomsStore;
  const { redisUrl, redisToken } = settings();
  if (redisUrl && redisToken) {
    g.audioRoomsStore = new RedisStore(new Redis({ url: redisUrl, token: redisToken }));
  } else if (process.env.VERCEL) {
    // Each request can run in a different instance on Vercel: rooms and
    // roles kept in memory would be lost between requests.
    throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  } else {
    g.audioRoomsStore = new MemoryStore();
  }
  return g.audioRoomsStore;
}

export interface Session {
  identity: string;
  name: string;
}

/**
 * The visitor: the identity made from the random id in their cookie, and the
 * name they chose. Replace this with your own sign-in. Null without a session.
 */
export function session(event: H3Event): Session | null {
  const id = getCookie(event, ID_COOKIE);
  const name = cleanName(getCookie(event, NAME_COOKIE));
  if (!isIdCookie(id) || !name) return null;
  return { identity: identityOf(apiSecret(), id), name };
}

export function requireSession(event: H3Event): Session {
  const s = session(event);
  if (!s) throw new HttpAnswer(401, 'choose a name first');
  return s;
}

/** Starts a session with this name, keeping the id when there is one. */
export function startSession(event: H3Event, name: string): Session {
  let id = getCookie(event, ID_COOKIE);
  const options = { httpOnly: true, sameSite: 'lax' as const, secure: !import.meta.dev, path: '/', maxAge: 30 * 24 * 3600 };
  if (!isIdCookie(id)) {
    id = newIdCookie();
    setCookie(event, ID_COOKIE, id, options);
  }
  setCookie(event, NAME_COOKIE, name, options);
  return { identity: identityOf(apiSecret(), id), name };
}

/** The room in the URL, or 404. */
export async function roomOf(event: H3Event): Promise<AudioRoom> {
  const id = getRouterParam(event, 'id');
  const room = isRoomId(id) ? await useStore().getRoom(id) : null;
  if (!room) throw new HttpAnswer(404, 'no such room');
  return room;
}

/** The room in the URL, when the visitor is its host; 403 otherwise. */
export async function hostRoom(event: H3Event): Promise<AudioRoom> {
  const me = requireSession(event);
  const room = await roomOf(event);
  if (room.host !== me.identity) throw new HttpAnswer(403, 'only the host can do this');
  await limit(event, me.identity, 'host', 60, 60);
  return room;
}

/** The JSON body of a host's request: { identity, ... }. */
export async function hostRequest(event: H3Event): Promise<Record<string, unknown>> {
  const body = await readBody<unknown>(event).catch(() => null);
  return body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
}

/** The identity the host's request is about: someone else in the room. */
export function targetIdentity(room: AudioRoom, body: Record<string, unknown>): string {
  const identity = body.identity;
  if (typeof identity !== 'string' || !/^u-[0-9a-f]{32}$/.test(identity)) throw new HttpAnswer(400, 'identity is missing');
  if (identity === room.host) throw new HttpAnswer(400, 'that is the host');
  return identity;
}

/**
 * The client's IP address as the hosting platform reports it, or "" when the
 * application runs without a proxy in front (on your computer). Behind your
 * own proxy, make sure it sets X-Forwarded-For and that clients cannot.
 */
export function clientIp(event: H3Event): string {
  const ip = getRequestIP(event, { xForwardedFor: true }) ?? '';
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
export function defineAudioRoomsHandler<T>(run: (event: H3Event) => Promise<T>) {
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
