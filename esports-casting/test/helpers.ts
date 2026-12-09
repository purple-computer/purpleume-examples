// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;

import { COOKIE, seal } from '../lib/session';

/** A request with a JSON body and, when given, a session cookie. */
export function request(path: string, session: object | null, body?: unknown, method = 'POST'): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (session) headers.cookie = `other=1; ${COOKIE}=${seal(session)}`;
  return new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

/** A request that carries a cookie as the server set it ("name=value"). */
export function withCookie(path: string, cookie: string, body?: unknown, method = 'POST'): Request {
  const headers: Record<string, string> = { cookie, 'content-type': 'application/json' };
  return new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

/** The "name=value" part of a Set-Cookie header. */
export function cookieOf(res: Response): string {
  const header = res.headers.get('set-cookie');
  if (!header) throw new Error('no cookie set');
  return header.split(';')[0];
}

/** Route Handler context for dynamic segments. */
export const ctx = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) });
