// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.ADMIN_PASSCODE = 'review desk 2026 open';

import { MemoryKv, setKv } from '../lib/kv';
import { setRest, type Rest } from '../lib/purpleume';
import { COOKIE, sessionValue } from '../lib/session';
import type { User } from '../lib/users';

export function freshKv(): MemoryKv {
  const store = new MemoryKv();
  setKv(store);
  return store;
}

export const ana: User = { id: 'ana', name: 'Ana' };
export const bo: User = { id: 'bo', name: 'Bo' };
export const cy: User = { id: 'cy', name: 'Cy' };
export const dee: User = { id: 'dee', name: 'Dee' };
export const staff: User = { id: 'st', name: 'staff', staff: true };

export function request(path: string, who: User | null, body?: unknown, method = 'POST'): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (who) headers.cookie = `${COOKIE}=${sessionValue(who)}`;
  return new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

/**
 * A stand-in for the REST client: `inRoom` lists who is in each room, and the
 * calls are recorded.
 */
export function fakeRest(inRoom: Record<string, string[]>, fail?: string): { calls: unknown[][] } {
  const calls: unknown[][] = [];
  setRest({
    participants: {
      list: async (room: string) => {
        if (!inRoom[room]) throw Object.assign(new Error('not_found'), { code: 'not_found' });
        return { data: inRoom[room].map((identity) => ({ identity, name: identity.slice(2).toUpperCase(), sid: 'pa', joinedAt: '', tracks: [] })), nextCursor: null };
      },
      remove: async (...args: unknown[]) => {
        calls.push(['remove', ...args]);
        if (fail) throw Object.assign(new Error(fail), { code: fail });
      },
    },
    rooms: {
      sendMessage: async (...args: unknown[]) => {
        calls.push(['sendMessage', ...args]);
      },
    },
  } as unknown as Rest);
  return { calls };
}
