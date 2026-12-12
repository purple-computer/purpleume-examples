// Shared by the Route Handlers. Server-side only.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { AccessToken, PurpleumeClient } from '@purpleume/server';
import { Redis } from '@upstash/redis';

import { isLoopback } from './ip';
import { MemoryStore } from './memory-store';
import { RedisStore } from './redis-store';
import type { Store, Viewer } from './store';

export class ConfigError extends Error {}

/** The one room of this application. Set STAGE_ROOM to run several stages from one project. */
export const stageRoom = () => process.env.STAGE_ROOM || 'live-stage';
/** The host's identity when they go live from the browser. */
export const HOST_IDENTITY = 'host';
/** The identity of a broadcast from OBS over WHIP. */
export const STUDIO_IDENTITY = 'studio';

function apiSecret(): string {
  const secret = process.env.PURPLEUME_API_SECRET;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return secret;
}

function hostPasscode(): string {
  const passcode = process.env.HOST_PASSCODE;
  if (!passcode) throw new ConfigError('Set HOST_PASSCODE (see .env.example).');
  // The sign-in page is public: a short passcode could be guessed.
  if (passcode.length < 12) throw new ConfigError('HOST_PASSCODE must be at least 12 characters.');
  return passcode;
}

let tokens: AccessToken | undefined;
let client: PurpleumeClient | undefined;

/** Signs connection tokens locally, without a request to purpleUMe. */
export function accessToken(): AccessToken {
  return (tokens ??= new AccessToken({ apiSecret: apiSecret() }));
}

/** The REST API: removing a guest from the stage. */
export function purpleume(): PurpleumeClient {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}

// The Upstash integration on Vercel sets KV_REST_API_*; a database created on
// upstash.com gives UPSTASH_REDIS_REST_*. Either works.
const redisUrl = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

// Kept on globalThis so that the development server's reloads keep one stage.
const g = globalThis as typeof globalThis & { liveStageStore?: Store };

export function store(): Store {
  if (g.liveStageStore) return g.liveStageStore;
  if (redisUrl && redisToken) {
    // Names are text that viewers type: keep them as strings.
    g.liveStageStore = new RedisStore(new Redis({ url: redisUrl, token: redisToken, automaticDeserialization: false }));
  } else if (process.env.VERCEL) {
    // Each request can run in a different instance on Vercel: a stage in
    // memory would forget raised hands between two requests.
    throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  } else {
    g.liveStageStore = new MemoryStore();
  }
  return g.liveStageStore;
}

const VIEWER_COOKIE = 'live-stage-viewer';

/**
 * The viewer's identity: a random id in a cookie, made on the first visit.
 * Viewers are anonymous here, so this is all the server knows about them.
 */
export async function viewerId(create: boolean): Promise<string | null> {
  const jar = await cookies();
  const id = jar.get(VIEWER_COOKIE)?.value;
  if (id && /^v-[0-9a-f-]{36}$/.test(id)) return id;
  if (!create) return null;
  const fresh = `v-${crypto.randomUUID()}`;
  jar.set(VIEWER_COOKIE, fresh, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 30 * 24 * 3600,
  });
  return fresh;
}

/** A display name as typed by a viewer: one line, at most 40 characters. */
export function cleanName(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
}

// The host's sign-in. This is a stand-in for your own sign-in: one shared
// passcode, checked on the server, and a signed cookie that lasts 12 hours.
const HOST_COOKIE = 'live-stage-host';
const HOST_SESSION_SECONDS = 12 * 3600;

function sessionKey(): Buffer {
  // Changing either the passcode or the API key signs every host out.
  return createHmac('sha256', apiSecret()).update(`live-stage-host:${hostPasscode()}`).digest();
}

function sign(expires: number): string {
  return createHmac('sha256', sessionKey()).update(`host:${expires}`).digest('base64url');
}

function same(a: string, b: string): boolean {
  // Compares digests, so the time taken says nothing about the passcode.
  return timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
}

/** Checks the passcode and, when it is right, sets the host's cookie. */
export async function signInHost(passcode: unknown): Promise<boolean> {
  if (typeof passcode !== 'string' || !same(passcode, hostPasscode())) return false;
  const expires = Math.floor(Date.now() / 1000) + HOST_SESSION_SECONDS;
  (await cookies()).set(HOST_COOKIE, `${expires}.${sign(expires)}`, {
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.NODE_ENV === 'production',
    maxAge: HOST_SESSION_SECONDS,
  });
  return true;
}

export async function signOutHost(): Promise<void> {
  (await cookies()).delete(HOST_COOKIE);
}

/** True when the request carries a valid host cookie. */
export async function isHost(): Promise<boolean> {
  const value = (await cookies()).get(HOST_COOKIE)?.value ?? '';
  const [expires, mac] = value.split('.');
  if (!/^\d+$/.test(expires ?? '') || !mac) return false;
  if (Number(expires) < Date.now() / 1000) return false;
  return same(mac, sign(Number(expires)));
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

/**
 * Answers 429 when the client is over the limit for this kind of request.
 * Viewers behind one network share an IP address, so the per-IP limit is
 * higher than the per-viewer one.
 */
export async function limited(request: Request, id: string, kind: string, limit: number, windowSeconds: number): Promise<Response | null> {
  const ip = clientIp(request);
  const ok = (await store().hit(`${kind}:id:${id}`, limit, windowSeconds)) && (!ip || (await store().hit(`${kind}:ip:${ip}`, limit * 20, windowSeconds)));
  return ok ? null : json({ error: 'too many requests, slow down' }, 429);
}

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

// purpleume:excerpt start
/**
 * A viewer's token, decided by the server from what the store says: a
 * view-only token in the audience, a token that can publish on stage.
 */
export function viewerToken(v: Viewer): string {
  const name = v.name || 'Guest';
  if (v.state === 'stage') {
    return accessToken().mint({
      room: stageRoom(),
      identity: v.stageIdentity,
      name,
      ttl: 600, // seconds to join; people already in the room stay connected
      // Written out: a token without grants allows everything.
      grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
      // Moderate this guest's video, whatever the project's default is.
      moderation: true,
    });
  }
  return accessToken().mint({
    room: stageRoom(),
    identity: v.id,
    name,
    ttl: 600,
    // Watch only: no track of any source can be published.
    grants: { publish: false, subscribe: true, sources: [], message: false },
  });
}
// purpleume:excerpt end

/** The host's token for the browser: camera and microphone, moderated. */
export function hostToken(): string {
  return accessToken().mint({
    room: stageRoom(),
    identity: HOST_IDENTITY,
    name: 'Host',
    ttl: 600,
    grants: { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false },
    moderation: true,
  });
}

/** How long OBS can connect with a WHIP token. */
export const WHIP_HOURS = 4;

/**
 * The host's token for OBS over WHIP. It is the stream key: OBS uses the same
 * token each time it connects or reconnects, so it lasts the whole broadcast
 * plus a margin, not 10 minutes like the browser tokens.
 */
export function whipToken(): string {
  return accessToken().mint({
    room: stageRoom(),
    identity: STUDIO_IDENTITY, // one encoder at a time: a second one replaces the first
    name: 'Host',
    ttl: WHIP_HOURS * 3600,
    grants: { publish: true, subscribe: false, sources: ['camera', 'microphone'], message: false },
    moderation: true,
  });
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

/** Reads a JSON body, or {} when there is none or it is not JSON. */
export async function body(request: Request): Promise<Record<string, unknown>> {
  try {
    const value: unknown = await request.json();
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
