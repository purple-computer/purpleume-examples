// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;

import { MemoryKv, setKv } from '../lib/kv';
import { sessionValue } from '../lib/session';

export function freshKv(): MemoryKv {
  const store = new MemoryKv();
  setKv(store);
  return store;
}

/** A request with the session cookie of `userId` (or none). */
export function request(path: string, userId: string | null, body?: unknown): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (userId) headers.cookie = `other=1; private-rooms-session=${sessionValue(userId)}`;
  return new Request(`http://localhost${path}`, { method: 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

export const params = (id: string) => ({ params: Promise.resolve({ id }) });
