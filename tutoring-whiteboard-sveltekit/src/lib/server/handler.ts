// Shared by the two +server.ts routes: never cached, a request limit per IP
// address, the API key secret, and the JSON answer of what lessons.ts decides.
import { json, type RequestEvent } from '@sveltejs/kit';
import { AccessToken } from '@purpleume/server';

import { allow, type Answer } from './lessons.ts';

let signer: { secret: string; tokens: AccessToken } | undefined;
/** Signs tokens locally, with a key derived from the secret: no request to purpleUMe. */
export function accessToken(secret: string): AccessToken {
  if (signer?.secret !== secret) signer = { secret, tokens: new AccessToken({ apiSecret: secret }) };
  return signer.tokens;
}

export async function answer(event: RequestEvent, secret: string | undefined, run: (body: unknown, secret: string) => Answer): Promise<Response> {
  const headers = { 'cache-control': 'no-store' };
  // getClientAddress: Vercel gives the client's address; with adapter-node
  // behind a proxy, set ADDRESS_HEADER (render.yaml does).
  if (!allow(event.getClientAddress())) return json({ error: 'too many requests, slow down' }, { status: 429, headers });
  if (!secret) {
    console.error('Set PURPLEUME_API_SECRET (see .env.example).');
    return json({ error: 'Set PURPLEUME_API_SECRET on the server' }, { status: 500, headers });
  }
  const a = run(await event.request.json().catch(() => null), secret);
  return json(a.body, { status: a.status, headers });
}
