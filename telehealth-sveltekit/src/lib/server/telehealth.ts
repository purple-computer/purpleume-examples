// Shared by the hooks, the form actions and the +server.ts routes. Under
// src/lib/server, which SvelteKit never bundles into the page.
import { error, json, type Cookies, type RequestEvent } from '@sveltejs/kit';
import { dev } from '$app/env';
import * as env from '$app/env/private';
import { AccessToken, PurpleumeClient } from '@purpleume/server';
import { Redis } from '@upstash/redis';

import { CLINICIAN_COOKIE, PATIENT_COOKIE, SESSION_SECONDS, seal, unseal, type Clinician, type Patient } from './session.ts';
import { MemoryStore, RedisStore, type Store } from './store.ts';
import type { Answer, Deps } from './visits.ts';

/** A setting is missing: answered as a 500 that says what to do. */
export class ConfigError extends Error {}

export function apiSecret(): string {
  if (!env.PURPLEUME_API_SECRET) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return env.PURPLEUME_API_SECRET;
}

export function clinicianPasscode(): string {
  const passcode = env.CLINICIAN_PASSCODE ?? '';
  if (passcode.length < 12) throw new ConfigError('Set CLINICIAN_PASSCODE to at least 12 characters (see .env.example).');
  return passcode;
}

/** The webhook signing secret, or "" when webhooks are not set up. */
export function webhookSecret(): string {
  return env.PURPLEUME_WEBHOOK_SECRET ?? '';
}

// Kept on globalThis so that the development server's reloads keep one store.
const g = globalThis as typeof globalThis & { telehealthStore?: Store };

export function visitStore(): Store {
  if (g.telehealthStore) return g.telehealthStore;
  const url = env.UPSTASH_REDIS_REST_URL ?? env.KV_REST_API_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN ?? env.KV_REST_API_TOKEN;
  if (url && token) {
    g.telehealthStore = new RedisStore(new Redis({ url, token }));
  } else if (env.VERCEL) {
    // Each request can run in a different instance on Vercel: visits in
    // memory would be lost between the clinician's and the patient's requests.
    throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  } else {
    g.telehealthStore = new MemoryStore();
  }
  return g.telehealthStore;
}

let tokens: AccessToken | undefined;
let client: PurpleumeClient | undefined;

/** What the visit functions in visits.ts need. */
export function visitDeps(): Deps {
  const secret = apiSecret();
  // Tokens are signed locally, with a key derived from the secret: no request to purpleUMe.
  tokens ??= new AccessToken({ apiSecret: secret });
  // The REST API: End visit closes the room.
  client ??= new PurpleumeClient({ apiSecret: secret });
  return { secret, store: visitStore(), tokens, rest: client };
}

// The signed cookies. They stand in for your sign-in: replace them with your
// auth library's session. What matters is that the server, not the browser,
// decides the identity and the room.
function setSession(cookies: Cookies, cookie: string, session: object | null): void {
  cookies.set(cookie, session ? seal(apiSecret(), cookie, session) : '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: !dev,
    path: '/',
    maxAge: session ? SESSION_SECONDS : 0,
  });
}

export const setClinician = (cookies: Cookies, c: Clinician | null) => setSession(cookies, CLINICIAN_COOKIE, c);
export const setPatient = (cookies: Cookies, p: Patient) => setSession(cookies, PATIENT_COOKIE, p);

/** The sessions in the request's cookies; hooks.server.ts puts them in locals. */
export function sessionsOf(cookies: Cookies): { clinician: Clinician | null; patient: Patient | null } {
  if (!env.PURPLEUME_API_SECRET) return { clinician: null, patient: null };
  return {
    clinician: unseal<Clinician>(env.PURPLEUME_API_SECRET, CLINICIAN_COOKIE, cookies.get(CLINICIAN_COOKIE)),
    patient: unseal<Patient>(env.PURPLEUME_API_SECRET, PATIENT_COOKIE, cookies.get(PATIENT_COOKIE)),
  };
}

/** The signed-in clinician; otherwise 401. Every clinic route and action calls it. */
export function requireClinician(event: Pick<RequestEvent, 'locals'>): Clinician {
  if (!event.locals.clinician) error(401, 'sign in as a clinician');
  return event.locals.clinician;
}

const hits = new Map<string, { count: number; until: number }>();
/** False when one address sent more than `max` requests of a kind in the window. Counted in memory, per instance. */
export function allow(address: string, kind: string, max: number, windowSeconds: number, now = Date.now()): boolean {
  const key = `${kind}:${address}`;
  if (hits.size > 10_000) for (const [k, v] of hits) if (v.until <= now) hits.delete(k);
  const h = hits.get(key);
  if (!h || h.until <= now) {
    hits.set(key, { count: 1, until: now + windowSeconds * 1000 });
    return true;
  }
  return ++h.count <= max;
}

/** The client's address: Vercel fills it in; behind a proxy, adapter-node reads ADDRESS_HEADER. */
export function addressOf(event: Pick<RequestEvent, 'getClientAddress'>): string {
  try {
    return event.getClientAddress();
  } catch {
    return 'unknown';
  }
}

/**
 * Runs a JSON route: an Answer of visits.ts as JSON (setting the patient's
 * cookie when it carries one), never cached, and a missing setting as a 500
 * that says what to do.
 */
export async function reply(event: Pick<RequestEvent, 'cookies'>, run: () => Promise<Answer>): Promise<Response> {
  const headers = { 'cache-control': 'no-store' };
  try {
    const answer = await run();
    if (answer.patient) setPatient(event.cookies, answer.patient);
    return json(answer.body, { status: answer.status, headers });
  } catch (err) {
    if (!(err instanceof ConfigError)) throw err;
    console.error(err.message);
    return json({ error: err.message }, { status: 500, headers });
  }
}
