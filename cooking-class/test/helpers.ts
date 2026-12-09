// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.INSTRUCTOR_PASSCODE = 'instructor passcode for tests';

import { INSTRUCTOR_COOKIE, instructorValue } from '../lib/session';

export const instructorCookie = () => `${INSTRUCTOR_COOKIE}=${instructorValue()}`;

export function request(path: string, cookie: string | null, body?: unknown): Request {
  const h: Record<string, string> = { 'content-type': 'application/json' };
  if (cookie) h.cookie = cookie;
  return new Request(`http://localhost${path}`, { method: 'POST', headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
}

export const params = (id: string) => ({ params: Promise.resolve({ id }) });

/** The name=value part of a Set-Cookie header. */
export const cookieFrom = (res: Response) => (res.headers.get('set-cookie') ?? '').split(';')[0];
