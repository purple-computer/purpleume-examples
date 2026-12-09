// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.VENUE_PASSCODE = 'rings and roses 77';
process.env.WEDDING_ROOM = 'wedding-test';

import { MemoryKv, setKv } from '../lib/kv';
import { setRest, type Rest } from '../lib/purpleume';
import { COOKIE, sessionValue } from '../lib/session';
import type { Session } from '../lib/wedding';

export function freshKv(): MemoryKv {
  const store = new MemoryKv();
  setKv(store);
  return store;
}

export const tanaka: Session = { kind: 'guest', id: '0a1b2c3d', household: 'tanaka', names: 'Aiko and Ken' };
export const garcia: Session = { kind: 'guest', id: '9f8e7d6c', household: 'garcia', names: 'Rosa' };
export const venue: Session = { kind: 'venue' };

/** A request with the session cookie of `who` (or none). */
export function request(path: string, who: Session | null, body?: unknown, method = 'POST', headers: Record<string, string> = {}): Request {
  const h: Record<string, string> = { 'content-type': 'application/json', ...headers };
  if (who) h.cookie = `other=1; ${COOKIE}=${sessionValue(who)}`;
  return new Request(`http://localhost${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
}

/** A stand-in for the REST client: records messages and closes, and lists `inRoom` as the participants. */
export function fakeRest(inRoom: string[] | 'not_found' = []): { sent: unknown[][]; closed: string[] } {
  const sent: unknown[][] = [];
  const closed: string[] = [];
  const notFound = () => Object.assign(new Error('room not found'), { code: 'not_found' });
  setRest({
    rooms: {
      sendMessage: async (...args: unknown[]) => {
        if (inRoom === 'not_found') throw notFound();
        sent.push(args);
      },
      close: async (room: string) => {
        if (inRoom === 'not_found') throw notFound();
        closed.push(room);
      },
    },
    participants: {
      listAll: async function* () {
        if (inRoom === 'not_found') throw notFound();
        for (const identity of inRoom) yield { identity, sid: 'pa_1', joinedAt: '', tracks: [] };
      },
    },
  } as unknown as Rest);
  return { sent, closed };
}
