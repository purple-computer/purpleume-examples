// A made-up secret of the right shape: tokens are signed locally, nothing is sent.
process.env.PURPLEUME_API_SECRET = `pum_sk_01JZ0000000000000000000000_${'a'.repeat(43)}`;
process.env.OFFICE_PASSCODE = 'correct-horse-battery';
process.env.TEAMS = 'Design, Customer Success';
process.env.ROOM_PREFIX = 'test-office-';

import { setRest, type Rest } from '../lib/purpleume';
import { signIn } from '../lib/session';

type P = { identity: string; name?: string; tracks: { source: string; muted: boolean }[] };

/** A stand-in for the REST client: `rooms` maps a room name to who is in it. */
export function standInRest(rooms: Record<string, P[]> = {}) {
  const calls: unknown[][] = [];
  setRest({
    rooms: {
      listAll: async function* () {
        calls.push(['listAll']);
        for (const [name, people] of Object.entries(rooms)) yield { name, participantCount: people.length };
      },
      sendMessage: async (room: string, msg: { to?: string[] }) => {
        calls.push(['sendMessage', room, msg]);
        if (!rooms[room]?.some((p) => msg.to?.includes(p.identity))) throw Object.assign(new Error('not found'), { code: 'not_found' });
      },
    },
    participants: {
      list: async (room: string) => {
        calls.push(['list', room]);
        if (!rooms[room]?.length) throw Object.assign(new Error('not found'), { code: 'not_found' });
        return { data: rooms[room], nextCursor: null };
      },
    },
  } as unknown as Rest);
  return calls;
}

export function sessionCookie(name = 'Ana'): string {
  const r = signIn('correct-horse-battery', name);
  if ('error' in r) throw new Error(r.error);
  return r.cookie.split(';')[0];
}

export function request(path: string, opts: { body?: unknown; cookie?: string; method?: string } = {}): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (opts.cookie) headers.cookie = opts.cookie;
  return new Request(`http://localhost${path}`, { method: opts.method ?? 'POST', headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
}
