import { AccessToken } from '@purpleume/server';

import { MemoryKv } from '../src/lib/server/kv.ts';
import type { Session } from '../src/lib/server/session.ts';
import type { Rest } from '../src/lib/server/webinar.ts';

// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
export const SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
export const tokens = new AccessToken({ apiSecret: SECRET });
export const ROOM = 'webinar-test';
export const PASSCODE = 'stage door 42 open';

export const presenter: Session = { id: 'p1', name: 'Pia', role: 'presenter' };
export const attendee: Session = { id: 'a1', name: 'Ann', role: 'attendee' };
export const attendee2: Session = { id: 'a2', name: 'Abe', role: 'attendee' };

export const freshKv = () => new MemoryKv();

/** Records the messages the routes send through the REST API. */
export function fakeRest(fail?: string): Rest & { sent: [string, { topic: string; payload: string; to?: string[] }][] } {
  const sent: [string, { topic: string; payload: string; to?: string[] }][] = [];
  return {
    sent,
    rooms: {
      sendMessage: async (room: string, msg: { topic: string; payload: string; to?: string[] }) => {
        sent.push([room, msg]);
        if (fail) throw Object.assign(new Error(fail), { code: fail });
        return { recipients: 1 };
      },
    },
  } as unknown as Rest & { sent: [string, { topic: string; payload: string; to?: string[] }][] };
}
