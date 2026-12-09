// Shared by the resource routes. The .server.ts suffix keeps this file, and
// the secrets it reads, out of the browser bundle.
import { createHmac } from 'node:crypto';

import { AccessToken, PurpleumeClient } from '@purpleume/server';
import { Redis } from '@upstash/redis';

import { isLoopback } from './ip';
import { MemoryStore } from './memory-store';
import { RedisStore } from './redis-store';
import type { Store } from './store';

export class ConfigError extends Error {}

function apiSecret(): string {
  const secret = process.env.PURPLEUME_API_SECRET;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET on the server (see .env.example).');
  return secret;
}

let tokens: AccessToken | undefined;

/** Signs connection tokens locally, without a request to purpleUMe. */
export function accessToken(): AccessToken {
  return (tokens ??= new AccessToken({ apiSecret: apiSecret() }));
}

/** What the routes use of the REST API: removing a participant. The tests pass a stand-in. */
export type Rest = Pick<PurpleumeClient, 'participants'>;
let client: Rest | undefined;
export function purpleume(): Rest {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}
export function setPurpleume(c: Rest): void {
  client = c;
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
const COOKIE_RE = /^u-[0-9a-f-]{36}$/;

/** The visitor's identity, and a Set-Cookie header when the cookie is new. */
export type Visitor = { id: string; setCookie?: string };

/**
 * The visitor's identity, made from a random id in a cookie on the first visit.
 * People are anonymous here, so this is all the server knows about them.
 *
 * The identity is not the cookie value itself: the other person in the call
 * sees the identity, and with the cookie value they could act as this visitor
 * (leave their match, report as them). The identity is an HMAC of the cookie
 * value, so it cannot be turned back into the cookie.
 */
export function visitorOf(request: Request, create: true): Visitor;
export function visitorOf(request: Request, create: false): Visitor | null;
export function visitorOf(request: Request, create: boolean): Visitor | null {
  const value = (request.headers.get('cookie') ?? '')
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  if (value && COOKIE_RE.test(value)) return { id: identityOf(value) };
  if (!create) return null;
  const fresh = `u-${crypto.randomUUID()}`;
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return { id: identityOf(fresh), setCookie: `${COOKIE}=${fresh}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30 * 24 * 3600}${secure}` };
}

/** The identity shown in the room for a cookie value. */
export function identityOf(cookieValue: string): string {
  const mac = createHmac('sha256', apiSecret()).update(`random-chat identity\n${cookieValue}`).digest('hex');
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
  // On your computer everyone shares the loopback address, so it says
  // nothing about who they are.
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

/** Only POST; a missing setting becomes a 500 that says what to do. */
export async function handle(request: Request, run: () => Promise<Response>): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'use POST' }, 405);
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
