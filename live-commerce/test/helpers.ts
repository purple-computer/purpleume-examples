// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.HOST_PASSCODE = 'studio door 42 open';
process.env.SHOW_ROOM = 'shop-test';

import { MemoryKv, setKv } from '../lib/kv';
import { setRest, type Rest } from '../lib/purpleume';
import { COOKIE, sessionValue } from '../lib/session';
import type { Session } from '../lib/shop';

export function freshKv(): MemoryKv {
  const store = new MemoryKv();
  setKv(store);
  return store;
}

export const host: Session = { id: 'h1', name: 'Hana', role: 'host' };
export const viewer: Session = { id: 'v1', name: 'Vic', role: 'viewer' };
export const viewer2: Session = { id: 'v2', name: 'Val', role: 'viewer' };

/** A request with the session cookie of `who` (or none). */
export function request(path: string, who: Session | null, body?: unknown, method = 'POST'): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (who) headers.cookie = `other=1; ${COOKIE}=${sessionValue(who)}`;
  return new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

/** Records the messages the routes send through the REST API. */
export function fakeRest(fail?: string): { sent: unknown[][] } {
  const sent: unknown[][] = [];
  setRest({
    rooms: {
      sendMessage: async (...args: unknown[]) => {
        sent.push(args);
        if (fail) throw Object.assign(new Error(fail), { code: fail });
      },
    },
  } as unknown as Rest);
  return { sent };
}
