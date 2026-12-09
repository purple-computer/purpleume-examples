// Shared by the server routes. Server-side only: Nuxt auto-imports these into
// server code, never into the page.
import { AccessToken, PurpleumeClient } from '@purpleume/server';
import { Redis } from '@upstash/redis';
import type { H3Event } from 'h3';

import { CLINICIAN_COOKIE, PATIENT_COOKIE, SESSION_SECONDS, seal, unseal, type Clinician, type Patient } from '../lib/session';
import { MemoryStore, RedisStore, type Store } from '../lib/store';
import type { Answer, Deps } from '../lib/visits';

/** A setting is missing: answered as a 500 that says what to do. */
export class ConfigError extends Error {}

/**
 * The private runtime config (nuxt.config.ts), never sent to the page. Each
 * value also comes from the name the other examples and the hosting platforms
 * use: PURPLEUME_API_SECRET, CLINICIAN_PASSCODE, and UPSTASH_REDIS_REST_* or
 * the KV_REST_API_* that the Upstash integration on Vercel sets.
 */
function settings() {
  const config = useRuntimeConfig();
  const env = process.env;
  return {
    apiSecret: config.purpleumeApiSecret || env.PURPLEUME_API_SECRET || '',
    webhookSecret: config.purpleumeWebhookSecret || env.PURPLEUME_WEBHOOK_SECRET || '',
    passcode: config.clinicianPasscode || env.CLINICIAN_PASSCODE || '',
    redisUrl: config.upstashRedisRestUrl || env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL || '',
    redisToken: config.upstashRedisRestToken || env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN || '',
  };
}

export function apiSecret(): string {
  const secret = settings().apiSecret;
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return secret;
}

export function clinicianPasscode(): string {
  const passcode = settings().passcode;
  if (passcode.length < 12) throw new ConfigError('Set CLINICIAN_PASSCODE to at least 12 characters (see .env.example).');
  return passcode;
}

/** The webhook signing secret, or "" when webhooks are not set up. */
export function webhookSecret(): string {
  return settings().webhookSecret;
}

// Kept on globalThis so that the development server's reloads keep one store.
const g = globalThis as typeof globalThis & { telehealthStore?: Store };

export function useVisitStore(): Store {
  if (g.telehealthStore) return g.telehealthStore;
  const { redisUrl, redisToken } = settings();
  if (redisUrl && redisToken) {
    g.telehealthStore = new RedisStore(new Redis({ url: redisUrl, token: redisToken }));
  } else if (process.env.VERCEL) {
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

/** What the visit functions in server/lib/visits.ts need. */
export function visitDeps(): Deps {
  const secret = apiSecret();
  // Tokens are signed locally, with a key derived from the secret: no request to purpleUMe.
  tokens ??= new AccessToken({ apiSecret: secret });
  // The REST API: End visit closes the room.
  client ??= new PurpleumeClient({ apiSecret: secret });
  return { secret, store: useVisitStore(), tokens, rest: client };
}

// The signed cookies. They stand in for your sign-in: replace them with your
// auth library's session (nuxt-auth-utils, for example). What matters is that
// the server, not the browser, decides the identity and the room.
function setSession(event: H3Event, cookie: string, session: object | null): void {
  setCookie(event, cookie, session ? seal(apiSecret(), cookie, session) : '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: !import.meta.dev,
    path: '/',
    maxAge: session ? SESSION_SECONDS : 0,
  });
}

export const setClinician = (event: H3Event, c: Clinician | null) => setSession(event, CLINICIAN_COOKIE, c);
export const setPatient = (event: H3Event, p: Patient) => setSession(event, PATIENT_COOKIE, p);

export function clinicianOf(event: H3Event): Clinician | null {
  return unseal<Clinician>(apiSecret(), CLINICIAN_COOKIE, getCookie(event, CLINICIAN_COOKIE));
}

/** The signed-in clinician; otherwise the route answers 401. */
export function requireClinician(event: H3Event): Clinician {
  const clinician = clinicianOf(event);
  if (!clinician) throw new HttpAnswer(401, 'sign in as a clinician');
  return clinician;
}

export function patientOf(event: H3Event): Patient | null {
  return unseal<Patient>(apiSecret(), PATIENT_COOKIE, getCookie(event, PATIENT_COOKIE));
}

const hits = new Map<string, { count: number; until: number }>();
/** Throws 429 when one IP address sends more than `max` requests of a kind in the window. Counted in memory, per instance. */
export function limit(event: H3Event, kind: string, max: number, windowSeconds: number): void {
  // getRequestIP with xForwardedFor: the platform's proxy (Vercel, Render)
  // puts the client first. Behind your own proxy, make sure it sets the header.
  const key = `${kind}:${getRequestIP(event, { xForwardedFor: true }) ?? 'unknown'}`;
  const now = Date.now();
  if (hits.size > 10_000) for (const [k, v] of hits) if (v.until <= now) hits.delete(k);
  const h = hits.get(key);
  if (!h || h.until <= now) hits.set(key, { count: 1, until: now + windowSeconds * 1000 });
  else if (++h.count > max) throw new HttpAnswer(429, 'too many requests, slow down');
}

/** An answer with a status and { error }, thrown from inside a handler. */
export class HttpAnswer extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Sends an Answer from server/lib/visits.ts, setting the patient's cookie when it carries one. */
export function reply(event: H3Event, answer: Answer) {
  if (answer.patient) setPatient(event, answer.patient);
  setResponseStatus(event, answer.status);
  return answer.body;
}

/**
 * Defines an API route that answers JSON { error } for HttpAnswer and for a
 * missing setting, is never cached, and counts requests per IP address.
 */
export function defineVisitHandler<T>(run: (event: H3Event) => Promise<T>) {
  return defineEventHandler(async (event) => {
    setHeader(event, 'cache-control', 'no-store');
    try {
      limit(event, 'api', 120, 60);
      return await run(event);
    } catch (err) {
      if (err instanceof HttpAnswer) {
        setResponseStatus(event, err.status);
        return { error: err.message };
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
