// Shared by the pages, the form actions and the token endpoint. Server-side
// only: it imports $app/env/private, which SvelteKit never bundles for the browser.
import { error, type Cookies, type RequestEvent } from '@sveltejs/kit';
import { AccessToken, PurpleumeClient } from '@purpleume/server';
import { Redis } from '@upstash/redis';
import { KV_REST_API_TOKEN, KV_REST_API_URL, PURPLEUME_API_SECRET, UPSTASH_REDIS_REST_TOKEN, UPSTASH_REDIS_REST_URL } from '$app/env/private';

import { cleanName, ID_COOKIE, identityOf, isIdCookie, NAME_COOKIE, newIdCookie } from './identity.ts';
import { isLoopback } from './ip.ts';
import { MemoryStore } from './memory-store.ts';
import { RedisStore } from './redis-store.ts';
import { isRoomId, type AudioRoom, type Role, type Store } from './store.ts';
import { mintRoomToken } from './tokens.ts';

export function apiSecret(): string {
  if (!PURPLEUME_API_SECRET) error(500, 'Set PURPLEUME_API_SECRET (see .env.example).');
  return PURPLEUME_API_SECRET;
}

let signer: { secret: string; tokens: AccessToken; api: PurpleumeClient } | undefined;
function clients() {
  const secret = apiSecret();
  if (signer?.secret !== secret) signer = { secret, tokens: new AccessToken({ apiSecret: secret }), api: new PurpleumeClient({ apiSecret: secret }) };
  return signer;
}

/** The REST API: messages from the server, mute, remove, close. */
export function purpleume(): PurpleumeClient {
  return clients().api;
}

/** A token for one room and one person, signed locally without a request to purpleUMe. */
export function mint(room: AudioRoom, identity: string, name: string, role: Role): string {
  return mintRoomToken(clients().tokens, room.id, identity, name, role);
}

// Kept on globalThis so that the development server's reloads keep one store.
const g = globalThis as typeof globalThis & { audioRoomsStore?: Store };

export function store(): Store {
  if (g.audioRoomsStore) return g.audioRoomsStore;
  const url = UPSTASH_REDIS_REST_URL || KV_REST_API_URL;
  const token = UPSTASH_REDIS_REST_TOKEN || KV_REST_API_TOKEN;
  if (url && token) {
    g.audioRoomsStore = new RedisStore(new Redis({ url, token }));
  } else if (process.env.VERCEL) {
    // Each request can run in a different instance on Vercel: rooms and
    // roles kept in memory would be lost between requests.
    error(500, 'Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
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
 * name they chose. Replace this with your own sign-in. Null without a name,
 * or before the secret is set.
 */
export function session(cookies: Cookies): Session | null {
  const id = cookies.get(ID_COOKIE);
  const name = cleanName(cookies.get(NAME_COOKIE));
  if (!isIdCookie(id) || !name || !PURPLEUME_API_SECRET) return null;
  return { identity: identityOf(PURPLEUME_API_SECRET, id), name };
}

/** Starts a session with this name, keeping the id when there is one. */
export function startSession(cookies: Cookies, name: string): Session {
  let id = cookies.get(ID_COOKIE);
  const options = { httpOnly: true, sameSite: 'lax' as const, path: '/', maxAge: 30 * 24 * 3600 };
  if (!isIdCookie(id)) {
    id = newIdCookie();
    cookies.set(ID_COOKIE, id, options);
  }
  cookies.set(NAME_COOKIE, name, options);
  return { identity: identityOf(apiSecret(), id), name };
}

/** The room of this id, or null. */
export async function findRoom(id: string | undefined): Promise<AudioRoom | null> {
  return isRoomId(id) ? store().getRoom(id) : null;
}

/**
 * The client's IP address as the hosting platform reports it, or "" when the
 * application runs without a proxy in front (on your computer). Behind your
 * own proxy, make sure it sets X-Forwarded-For and that clients cannot.
 */
export function clientIp(request: Request): string {
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? '';
  return isLoopback(ip) ? '' : ip;
}

/** False when the client is over the limit for this kind of request. */
export async function allowed(event: Pick<RequestEvent, 'request'>, id: string, kind: string, max: number, windowSeconds: number): Promise<boolean> {
  const s = store();
  const ip = clientIp(event.request);
  return (await s.hit(`${kind}:id:${id}`, max, windowSeconds)) && (!ip || (await s.hit(`${kind}:ip:${ip}`, max * 4, windowSeconds)));
}
