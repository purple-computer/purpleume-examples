// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.INTERVIEWER_PASSCODE = 'interviewer passcode for tests';
process.env.RECORDER_URL = 'http://recorder.test';
process.env.RECORDER_SECRET = 'recorder secret for tests';

import { MemoryKv, setKv } from '../lib/kv';
import { COOKIE, sessionValue } from '../lib/session';

export function freshKv(): MemoryKv {
  const store = new MemoryKv();
  setKv(store);
  return store;
}

/** A signed-in interviewer's cookie value. */
export const signedIn = (name = 'Ivy') => sessionValue(name);

export function request(path: string, cookie: string | null, body?: unknown, method = 'POST', headers: Record<string, string> = {}): Request {
  const h: Record<string, string> = { 'content-type': 'application/json', ...headers };
  if (cookie) h.cookie = `${COOKIE}=${cookie}`;
  return new Request(`http://localhost${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
}

export const params = (id: string) => ({ params: Promise.resolve({ id }) });
