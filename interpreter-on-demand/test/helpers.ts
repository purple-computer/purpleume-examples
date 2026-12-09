// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.HOST_PASSCODE = 'correct-horse-battery';
process.env.INTERPRETER_PASSCODE = 'interpreters-only-1234';
process.env.ROOM_PREFIX = 'test-call-';

import { signIn } from '../lib/host';
import { MemoryKv, setKv } from '../lib/kv';
import { setRest, type Rest } from '../lib/purpleume';
import { POST as interpreterSignIn } from '../app/api/interpreter/route';

export function freshKv(): MemoryKv {
  const store = new MemoryKv();
  setKv(store);
  return store;
}

/** A stand-in for the REST client: records calls; `inRoom` is who participants.list returns. */
export function standInRest(inRoom: { identity: string; joinedAt: string }[] = []) {
  const calls: unknown[][] = [];
  setRest({
    rooms: { sendMessage: async (...a: unknown[]) => void calls.push(['sendMessage', ...a]) },
    participants: {
      list: async (...a: unknown[]) => {
        calls.push(['list', ...a]);
        return { data: inRoom, nextCursor: null };
      },
      remove: async (...a: unknown[]) => void calls.push(['remove', ...a]),
    },
  } as unknown as Rest);
  return { calls, inRoom };
}

export const hostCookie = () => signIn('correct-horse-battery')!.split(';')[0];

export function request(path: string, opts: { body?: unknown; cookie?: string; method?: string } = {}): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (opts.cookie) headers.cookie = opts.cookie;
  return new Request(`http://localhost${path}`, { method: opts.method ?? 'POST', headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
}

/** Signs an interpreter in and returns their cookie. */
export async function interpreter(name: string, pairs: string[]): Promise<string> {
  const res = await interpreterSignIn(request('/api/interpreter', { body: { passcode: 'interpreters-only-1234', name, pairs } }));
  if (res.status !== 200) throw new Error(`sign-in ${res.status}`);
  return (res.headers.get('set-cookie') ?? '').split(';')[0];
}
