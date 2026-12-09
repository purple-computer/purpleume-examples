// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.HOST_PASSCODE = 'correct-horse-battery';
process.env.MEET_ROOM = 'test-meet';

import { signIn } from '../lib/host';
import { MemoryKv, setKv } from '../lib/kv';
import { setRest, type Rest } from '../lib/purpleume';

export function freshKv(): MemoryKv {
  const store = new MemoryKv();
  setKv(store);
  return store;
}

/** A stand-in for the REST client: records the calls; `inRoom` is who participants.list returns. */
export function standInRest(inRoom: string[] = []) {
  const calls: unknown[][] = [];
  setRest({
    rooms: { sendMessage: async (...a: unknown[]) => void calls.push(['sendMessage', ...a]) },
    participants: {
      list: async (...a: unknown[]) => {
        calls.push(['list', ...a]);
        return { data: inRoom.map((identity) => ({ identity })), nextCursor: null };
      },
      remove: async (...a: unknown[]) => void calls.push(['remove', ...a]),
    },
  } as unknown as Rest);
  return { calls, inRoom };
}

const hostCookie = () => signIn('correct-horse-battery')!.split(';')[0];

export function request(path: string, opts: { body?: unknown; ticket?: string; host?: boolean; method?: string } = {}): Request {
  const cookies: string[] = [];
  if (opts.ticket) cookies.push(`fan-meeting-ticket=${opts.ticket}`);
  if (opts.host) cookies.push(hostCookie());
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (cookies.length) headers.cookie = cookies.join('; ');
  return new Request(`http://localhost${path}`, { method: opts.method ?? 'POST', headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
}
