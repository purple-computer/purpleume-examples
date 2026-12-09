// Shared by the hook, the join action and the +server.ts routes. Under
// src/lib/server, which SvelteKit never bundles into the page.
import { json, type Cookies, type RequestEvent } from '@sveltejs/kit';
import { dev } from '$app/env';
import * as env from '$app/env/private';
import { AccessToken, PurpleumeClient } from '@purpleume/server';

import { MemoryKv, RedisKv, type Kv } from './kv.ts';
import { COOKIE, readValue, SESSION_SECONDS, sessionValue, type Session } from './session.ts';
import type { Answer, Rest } from './webinar.ts';

/** A setting is missing: answered as a 500 that says what to do. */
export class ConfigError extends Error {}

export function apiSecret(): string {
  if (!env.PURPLEUME_API_SECRET) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return env.PURPLEUME_API_SECRET;
}

/** One room per deployment. Set WEBINAR_ROOM to run another webinar. */
export function room(): string {
  return env.WEBINAR_ROOM || 'webinar';
}

export function presenterPasscode(): string {
  return env.PRESENTER_PASSCODE ?? '';
}

/** The webhook signing secret, or "" when webhooks are not set up. */
export function webhookSecret(): string {
  return env.PURPLEUME_WEBHOOK_SECRET ?? '';
}

let tokens: AccessToken | undefined;
/** Signs connection tokens locally, without a request to purpleUMe. */
export function accessToken(): AccessToken {
  return (tokens ??= new AccessToken({ apiSecret: apiSecret() }));
}

let client: Rest | undefined;
/** The REST API: messages from the server to everyone in the room. */
export function rest(): Rest {
  return (client ??= new PurpleumeClient({ apiSecret: apiSecret() }));
}

// Kept on globalThis so that the development server's reloads keep one store.
const g = globalThis as typeof globalThis & { webinarKv?: Kv };

export function kv(): Kv {
  if (g.webinarKv) return g.webinarKv;
  const url = env.UPSTASH_REDIS_REST_URL ?? env.KV_REST_API_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN ?? env.KV_REST_API_TOKEN;
  if (url && token) g.webinarKv = new RedisKv(url, token, 'webinar:');
  else if (env.VERCEL) throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  else g.webinarKv = new MemoryKv();
  return g.webinarKv;
}

/** The visitor's session from the signed cookie, or null. hooks.server.ts puts it in locals. */
export function sessionOf(cookies: Cookies): Session | null {
  if (!env.PURPLEUME_API_SECRET) return null;
  return readValue(env.PURPLEUME_API_SECRET, cookies.get(COOKIE));
}

/** Sets the signed session cookie, or clears it. */
export function setSession(cookies: Cookies, session: Session | null): void {
  if (!session) return cookies.delete(COOKIE, { path: '/' });
  cookies.set(COOKIE, sessionValue(apiSecret(), session), { httpOnly: true, sameSite: 'lax', secure: !dev, path: '/', maxAge: SESSION_SECONDS });
}

/** The client's address: Vercel fills it in; behind a proxy, adapter-node reads ADDRESS_HEADER. */
export function clientIp(event: Pick<RequestEvent, 'getClientAddress'>): string {
  try {
    return event.getClientAddress() ?? '';
  } catch {
    return '';
  }
}

/** The JSON body of a request, or null. */
export async function bodyOf(request: Request): Promise<unknown> {
  return request.json().catch(() => null);
}

/**
 * Runs a JSON route: what `run` decided, as JSON, never cached; a missing
 * setting as a 500 that says what to set. With `session: true` (the default)
 * a visitor without a session gets 401.
 */
export async function respond(
  event: Pick<RequestEvent, 'locals'>,
  run: (session: Session) => Promise<Answer>,
  opts: { session: boolean } = { session: true },
): Promise<Response> {
  const headers = { 'cache-control': 'no-store' };
  try {
    const session = event.locals.session;
    if (opts.session && !session) return json({ error: 'join first' }, { status: 401, headers });
    const answer = await run(session!);
    return json(answer.body, { status: answer.status, headers });
  } catch (err) {
    if (!(err instanceof ConfigError)) throw err;
    console.error(err.message);
    return json({ error: err.message }, { status: 500, headers });
  }
}
