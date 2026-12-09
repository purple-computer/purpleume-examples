// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.SPEAKER_PASSCODE = 'keynote door 42 open';
process.env.STAFF_PASSCODE = 'booth staff only 7';
process.env.EVENT_ID = 'devconf-test';

import type { Session } from '../lib/event';
import { MemoryKv, setKv } from '../lib/kv';
import { setRest, type Rest } from '../lib/purpleume';
import { COOKIE, sessionValue } from '../lib/session';

export function freshKv(): MemoryKv {
  const store = new MemoryKv();
  setKv(store);
  return store;
}

export const speaker: Session = { id: 's1', name: 'Sia', role: 'speaker' };
export const staff: Session = { id: 't1', name: 'Tom', role: 'staff' };
export const attendee: Session = { id: 'a1', name: 'Ann', role: 'attendee' };

/** A request with the badge cookie of `who` (or none). */
export function request(path: string, who: Session | null, body?: unknown, method = 'POST'): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (who) headers.cookie = `other=1; ${COOKIE}=${sessionValue(who)}`;
  return new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

/**
 * A stand-in for the REST client: `open` rooms with their participant counts;
 * records sends. A room in `vanish` is listed but gone when the message is sent.
 */
export function fakeRest(open: Record<string, number>, vanish: string[] = []): { sent: { room: string; topic?: string; payload: string }[] } {
  const sent: { room: string; topic?: string; payload: string }[] = [];
  setRest({
    rooms: {
      listAll: async function* () {
        for (const [name, participantCount] of Object.entries(open)) yield { name, participantCount, region: 'global', sid: 'rm_1', createdAt: '', moderated: false };
      },
      sendMessage: async (room: string, req: { topic?: string; payload: string }) => {
        if (vanish.includes(room)) throw Object.assign(new Error('room not found'), { code: 'not_found' });
        sent.push({ room, ...req });
      },
    },
  } as unknown as Rest);
  return { sent };
}
