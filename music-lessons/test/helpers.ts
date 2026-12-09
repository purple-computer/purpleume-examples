// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.TEACHER_PASSCODE = 'teacher passcode for tests';

import { COOKIE, sessionValue } from '../lib/session';

export const teacherCookie = () => sessionValue();

export function request(path: string, cookie: string | null, body?: unknown): Request {
  const h: Record<string, string> = { 'content-type': 'application/json' };
  if (cookie) h.cookie = `${COOKIE}=${cookie}`;
  return new Request(`http://localhost${path}`, { method: 'POST', headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
}

export const params = (id: string) => ({ params: Promise.resolve({ id }) });
