// Shared by the server routes. Server-side only: Nuxt auto-imports these into
// server code, never into the page.
import { AccessToken, PurpleumeClient } from '@purpleume/server';
import type { H3Event } from 'h3';

import { ConfigError } from '../lib/errors';
import { MemoryKv, RedisKv, type Kv } from '../lib/kv';
import type { RecorderSettings } from '../lib/recorder';
import { COOKIE, SESSION_SECONDS, interviewerFromValue, sessionValue, type Interviewer } from '../lib/session';
import type { Answer } from '../lib/tokens';

// The private runtime config (nuxt.config.ts), never sent to the page. Each
// value also comes from the name in .env.example.
const config = () => useRuntimeConfig();

export function apiSecret(): string {
  const secret = config().purpleumeApiSecret || process.env.PURPLEUME_API_SECRET || '';
  if (!secret) throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
  return secret;
}

/** The passcode interviewers sign in with. It stands in for your sign-in. */
export function interviewerPasscode(): string {
  const passcode = config().interviewerPasscode || process.env.INTERVIEWER_PASSCODE || '';
  if (passcode.length < 12) throw new ConfigError('Set INTERVIEWER_PASSCODE (12 or more characters, see .env.example).');
  return passcode;
}

/** The signing secret of the webhook endpoint (whsec_...), or '' when webhooks are not set up. */
export function webhookSecret(): string {
  return config().purpleumeWebhookSecret || process.env.PURPLEUME_WEBHOOK_SECRET || '';
}

function recorderValues() {
  return {
    url: (config().recorderUrl || process.env.RECORDER_URL || '').replace(/\/$/, ''),
    secret: config().recorderSecret || process.env.RECORDER_SECRET || '',
  };
}
export function recorderConfigured(): boolean {
  const { url, secret } = recorderValues();
  return Boolean(url && secret.length >= 16);
}
export function recorderSettings(): RecorderSettings {
  if (!recorderConfigured()) throw new ConfigError('Set RECORDER_URL and RECORDER_SECRET (16 or more characters) to record (see the README).');
  return recorderValues();
}

let signer: { secret: string; tokens: AccessToken } | undefined;
/** Signs tokens locally, with a key derived from the secret: no request to purpleUMe. */
export function useAccessToken(): AccessToken {
  const secret = apiSecret();
  if (signer?.secret !== secret) signer = { secret, tokens: new AccessToken({ apiSecret: secret }) };
  return signer.tokens;
}

let client: { secret: string; rest: PurpleumeClient } | undefined;
/** The REST API (remove a participant). */
export function usePurpleume(): PurpleumeClient {
  const secret = apiSecret();
  if (client?.secret !== secret) client = { secret, rest: new PurpleumeClient({ apiSecret: secret }) };
  return client.rest;
}

let store: Kv | undefined;
/**
 * Upstash Redis when its two variables are set (the Upstash integration on
 * Vercel sets KV_REST_API_*; a database created on upstash.com gives
 * UPSTASH_REDIS_REST_*), otherwise the memory of this one process.
 */
export function useKv(): Kv {
  if (store) return store;
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) store = new RedisKv(url, token);
  // On Vercel every request may run in a new instance: memory would forget.
  else if (process.env.VERCEL) throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  else store = new MemoryKv();
  return store;
}

/** The signed-in interviewer of a request, or null. */
export function interviewerOf(event: H3Event): Interviewer | null {
  return interviewerFromValue(apiSecret(), getCookie(event, COOKIE));
}

export function signIn(event: H3Event, name: string): void {
  setCookie(event, COOKIE, sessionValue(apiSecret(), name), {
    httpOnly: true,
    sameSite: 'lax',
    secure: !import.meta.dev,
    path: '/',
    maxAge: SESSION_SECONDS,
  });
}

export function signOut(event: H3Event): void {
  deleteCookie(event, COOKIE, { path: '/' });
}

/** The [id] of the route. */
export const interviewId = (event: H3Event) => getRouterParam(event, 'id') ?? '';

/** The JSON body, or null when it is not JSON. */
export const jsonBody = (event: H3Event) => readBody<unknown>(event).catch(() => null);

/** An API route that answers JSON { error } for a missing setting, and is never cached. */
export function defineInterviewHandler<T>(run: (event: H3Event) => Promise<T> | T) {
  return defineEventHandler(async (event) => {
    setResponseHeader(event, 'cache-control', 'no-store');
    try {
      return await run(event);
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

/** Sets the status of an { status, body } answer and returns the body. */
export function answer(event: H3Event, a: Answer): Answer['body'] {
  setResponseStatus(event, a.status);
  return a.body;
}
