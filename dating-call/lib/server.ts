// Shared by the Route Handlers. Server-side only.
import { AccessToken, PurpleumeClient } from '@purpleume/server';
import { Redis } from '@upstash/redis';

import { isLoopback } from './ip';
import { MemoryStore } from './memory-store';
import { RedisStore } from './redis-store';
import { getUser } from './session';
import { peerOf } from './store';
import type { Call, EndReason, Store } from './store';
import { findUser } from './users';
import type { User } from './users';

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

/** The REST API: removing a participant, closing a room. */
export function purpleume(): PurpleumeClient {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}

// The Upstash integration on Vercel sets KV_REST_API_*; a database created on
// upstash.com gives UPSTASH_REDIS_REST_*. Either works.
const redisUrl = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

// Kept on globalThis so that the development server's reloads keep one store.
const g = globalThis as typeof globalThis & { datingCallStore?: Store };

export function store(): Store {
  if (g.datingCallStore) return g.datingCallStore;
  if (redisUrl && redisToken) {
    g.datingCallStore = new RedisStore(new Redis({ url: redisUrl, token: redisToken }));
  } else if (process.env.VERCEL) {
    // Each request can run in a different instance on Vercel: calls kept in
    // memory would not reach the other person.
    throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  } else {
    g.datingCallStore = new MemoryStore();
  }
  return g.datingCallStore;
}

/** The signed-in user, or a 401 answer. */
export async function requireUser(): Promise<User | Response> {
  return (await getUser()) ?? json({ error: 'not signed in' }, 401);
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

/** Answers 429 when the user or their IP address is over the limit for this kind of request. */
export async function limited(request: Request, userId: string, kind: string, limit: number, windowSeconds: number): Promise<Response | null> {
  const ip = clientIp(request);
  const ok = (await store().hit(`${kind}:id:${userId}`, limit, windowSeconds)) && (!ip || (await store().hit(`${kind}:ip:${ip}`, limit * 4, windowSeconds)));
  return ok ? null : json({ error: 'too many requests, slow down' }, 429);
}

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

/** A connection token for one call: the room and the identity come from the server. */
export function mint(room: string, user: User): string {
  return accessToken().mint({
    room,
    identity: user.id,
    name: user.name,
    ttl: 600, // seconds to join; people already in the call stay connected
    // Written out: a token without grants allows everything.
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
    // Moderate this participant's video, whatever the project's default is.
    moderation: true,
  });
}

/** Reads `{ "id": "call-..." }` from the request body. */
export async function callIdFrom(request: Request): Promise<string | null> {
  const body = await request.json().catch(() => null);
  const id = body && typeof body.id === 'string' ? body.id : '';
  return /^call-[0-9a-f-]{36}$/.test(id) ? id : null;
}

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

/** What the page needs to know about a call, from one user's side. */
export type CallView = {
  id: string;
  state: Call['state'];
  reason: EndReason | null;
  direction: 'outgoing' | 'incoming';
  peer: { id: string; name: string };
  /** The user ended it themselves. */
  endedByMe: boolean;
};

export function view(call: Call | null, me: User): CallView | null {
  if (!call) return null;
  const peerId = peerOf(call, me.id);
  if (!peerId) return null;
  return {
    id: call.id,
    state: call.state,
    reason: call.reason ?? null,
    direction: call.caller === me.id ? 'outgoing' : 'incoming',
    peer: { id: peerId, name: findUser(peerId)?.name ?? peerId },
    endedByMe: call.endedBy === me.id,
  };
}
