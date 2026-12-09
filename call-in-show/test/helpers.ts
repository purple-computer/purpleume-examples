// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.HOST_PASSCODE = 'correct-horse-battery';
process.env.SHOW_ROOM = 'test-show';

import { signIn } from '../lib/host';
import { MemoryKv, setKv } from '../lib/kv';
import { setRest, type Rest } from '../lib/purpleume';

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
  setRest({
    rooms: { sendMessage: record('sendMessage') },
    participants: { remove: record('remove'), mute: record('mute') },
  } as unknown as Rest);
  return calls;
}

export const VIEWER = `v-${'1'.repeat(8)}-1111-1111-1111-${'1'.repeat(12)}`;
const hostCookie = () => signIn('correct-horse-battery')!.split(';')[0];

export function request(path: string, opts: { body?: unknown; viewer?: string; host?: boolean; method?: string } = {}): Request {
  const cookies: string[] = [];
  if (opts.viewer) cookies.push(`call-in-show-viewer=${opts.viewer}`);
  if (opts.host) cookies.push(hostCookie());
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (cookies.length) headers.cookie = cookies.join('; ');
  return new Request(`http://localhost${path}`, {
    method: opts.method ?? 'POST',
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
}
