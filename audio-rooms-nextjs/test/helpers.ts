// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.HOST_PASSCODE = 'host passcode for tests';

import { HOST_COOKIE, hostValue, LISTENER_COOKIE, listenerValue } from '../lib/session';

export const hostCookie = () => `${HOST_COOKIE}=${hostValue()}`;
export const listenerCookie = (name = 'Kim') => `${LISTENER_COOKIE}=${listenerValue(name)}`;

export function request(path: string, cookie: string | null, body?: unknown): Request {
  const h: Record<string, string> = { 'content-type': 'application/json' };
  if (cookie) h.cookie = cookie;
  return new Request(`http://localhost${path}`, { method: 'POST', headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
}

export const params = (id: string) => ({ params: Promise.resolve({ id }) });
