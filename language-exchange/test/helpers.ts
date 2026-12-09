// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.SESSION_SECONDS = '600';

import type { Profile } from '../lib/exchange';
import { MemoryKv, setKv } from '../lib/kv';
import { setRest, type Rest } from '../lib/purpleume';
import { COOKIE, sessionValue } from '../lib/session';

export function freshKv(): MemoryKv {
  const store = new MemoryKv();
  setKv(store);
  return store;
}

export const yuki: Profile = { id: 'yuki', name: 'Yuki', speaks: 'ja', learns: 'en' };
export const sam: Profile = { id: 'sam', name: 'Sam', speaks: 'en', learns: 'ja' };
export const ana: Profile = { id: 'ana', name: 'Ana', speaks: 'es', learns: 'en' };

export function request(path: string, who: Profile | null, body?: unknown): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (who) headers.cookie = `${COOKIE}=${sessionValue(who)}`;
  return new Request(`http://localhost${path}`, { method: 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

/** Records the REST calls the routes make. */
export function fakeRest(fail?: string): { calls: unknown[][] } {
  const calls: unknown[][] = [];
  const record = (name: string) => async (...args: unknown[]) => {
    calls.push([name, ...args]);
    if (fail) throw Object.assign(new Error(fail), { code: fail });
  };
  setRest({ rooms: { sendMessage: record('sendMessage'), close: record('close') }, participants: { remove: record('remove') } } as unknown as Rest);
  return { calls };
}
