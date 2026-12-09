// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.HOST_PASSCODE = 'correct-horse-battery';
process.env.AMA_ROOM = 'test-ama';

import { MemoryKv, setKv } from '../lib/kv';
import { setRest, type Rest } from '../lib/purpleume';
import { signIn } from '../lib/staff';

export function freshKv(): MemoryKv {
  const store = new MemoryKv();
  setKv(store);
  return store;
}

/** A stand-in for the REST client that records the calls. */
export function standInRest(fail: { code?: string } | null = null) {
  const calls: unknown[][] = [];
  const record = (name: string) => async (...args: unknown[]) => {
    calls.push([name, ...args]);
    if (fail) throw Object.assign(new Error(fail.code ?? 'failed'), fail);
  };
  setRest({ rooms: { sendMessage: record('sendMessage'), close: record('close') }, participants: {} } as unknown as Rest);
  return calls;
}

export const viewer = (n: number) => `v-${String(n).repeat(8)}-1111-1111-1111-${'1'.repeat(12)}`;
const staffCookie = () => signIn('correct-horse-battery')!.split(';')[0];

export function request(path: string, opts: { body?: unknown; viewer?: string; staff?: boolean; method?: string } = {}): Request {
  const cookies: string[] = [];
  if (opts.viewer) cookies.push(`ama-live-viewer=${opts.viewer}`);
  if (opts.staff) cookies.push(staffCookie());
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (cookies.length) headers.cookie = cookies.join('; ');
  return new Request(`http://localhost${path}`, { method: opts.method ?? 'POST', headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
}
