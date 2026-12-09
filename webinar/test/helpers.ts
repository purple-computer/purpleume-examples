// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.PRESENTER_PASSCODE = 'stage door 42 open';
process.env.WEBINAR_ROOM = 'webinar-test';

import { MemoryKv, setKv } from '../lib/kv';
import { setRest, type Rest } from '../lib/purpleume';
import { COOKIE, sessionValue } from '../lib/session';
import type { Session } from '../lib/webinar';

export function freshKv(): MemoryKv {
  const store = new MemoryKv();
  setKv(store);
  return store;
}

export const presenter: Session = { id: 'p1', name: 'Pia', role: 'presenter' };
export const attendee: Session = { id: 'a1', name: 'Ann', role: 'attendee' };
export const attendee2: Session = { id: 'a2', name: 'Abe', role: 'attendee' };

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
