// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.HOST_PASSCODE = 'correct-horse-battery';

import { signIn } from '../lib/host';
import { MemoryKv, setKv } from '../lib/kv';

export function freshKv(): MemoryKv {
  const store = new MemoryKv();
  setKv(store);
  return store;
}

const hostCookie = () => signIn('correct-horse-battery')!.split(';')[0];

export function request(path: string, body?: unknown, host = false): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (host) headers.cookie = hostCookie();
  return new Request(`http://localhost${path}`, { method: 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

export const params = (id: string) => ({ params: Promise.resolve({ id }) });
