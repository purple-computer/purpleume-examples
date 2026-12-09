// Shared by the +server.ts routes. Under src/lib/server, which SvelteKit never
// bundles into the page.
import { json, type RequestEvent } from '@sveltejs/kit';
import * as env from '$app/env/private';
import { AccessToken } from '@purpleume/server';

import { allow, type Answer } from './party.ts';

/** The host passcode, or "" when it is not set. */
export function hostPasscode(): string {
  return env.HOST_PASSCODE ?? '';
}

let signer: { secret: string; tokens: AccessToken } | undefined;
/** Signs tokens locally, with a key derived from the secret: no request to purpleUMe. */
export function accessToken(secret: string): AccessToken {
  if (signer?.secret !== secret) signer = { secret, tokens: new AccessToken({ apiSecret: secret }) };
  return signer.tokens;
}

/** The client's address: Vercel fills it in; behind a proxy, adapter-node reads ADDRESS_HEADER. */
function addressOf(event: Pick<RequestEvent, 'getClientAddress'>): string {
  try {
    return event.getClientAddress() || 'unknown';
  } catch {
    return 'unknown';
  }
}

/**
 * Runs a route: limits requests per address, needs the API key secret, and
 * answers what `run` decided, as JSON. Never cached.
 */
export async function handle<T>(event: Pick<RequestEvent, 'request' | 'getClientAddress'>, run: (body: unknown, apiSecret: string) => Answer<T>): Promise<Response> {
  const headers = { 'cache-control': 'no-store' };
  if (!allow(addressOf(event))) return json({ error: 'too many requests, slow down' }, { status: 429, headers });
  const apiSecret = env.PURPLEUME_API_SECRET;
  if (!apiSecret) {
    console.error('Set PURPLEUME_API_SECRET (see .env.example).');
    return json({ error: 'Set PURPLEUME_API_SECRET on the server' }, { status: 500, headers });
  }
  const body = await event.request.json().catch(() => null);
  const answer = run(body, apiSecret);
  return json(answer.body, { status: answer.status, headers });
}
