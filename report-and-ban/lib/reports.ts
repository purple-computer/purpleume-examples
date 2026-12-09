// Reports, cases and the blocklist: the app's side of moderation. purpleUMe
// moves people out of rooms; who is reported, reviewed and banned is your data.
import { withLock, type Kv } from './kv';
import { notFound, type Rest } from './purpleume';
import { AUTO_REMOVE_REPORTS, type Reason } from './rules';

export interface Report {
  room: string;
  reporter: string;
  reported: string;
  reason: Reason;
  comment: string;
  at: number;
}

export type Decision = 'ban' | 'dismiss' | 'warn';

export interface Case {
  identity: string;
  name?: string;
  status: 'open' | 'closed';
  reports: Report[];
  /** Rooms the person was reported in. */
  rooms: string[];
  autoRemoved?: { room: string; at: number };
  decisions: { decision: Decision; by: string; at: number; until?: number }[];
  /** From the webhook: when purpleUMe took them out of a room, and why. */
  removals: { room: string; reason: string; at: number }[];
}

export interface Block {
  until: number;
  reason: string;
}

const KEEP_CASES = 500;

export async function getCase(store: Kv, identity: string): Promise<Case | null> {
  return store.get<Case>(`case:${identity}`);
}

async function updateCase(store: Kv, identity: string, change: (c: Case) => void): Promise<Case> {
  return withLock(store, `case:${identity}`, async () => {
    const c = (await getCase(store, identity)) ?? { identity, status: 'open', reports: [], rooms: [], decisions: [], removals: [] };
    const isNew = c.reports.length === 0 && c.decisions.length === 0;
    change(c);
    await store.set(`case:${identity}`, c);
    if (isNew) await store.push('cases', identity, KEEP_CASES);
    return c;
  });
}

/**
 * Stores a report. When enough different people in the room have reported the
 * same person, they are removed from the room at once (without a ban) and the
 * case waits for review.
 */
export async function fileReport(store: Kv, rest: Rest, report: Report, reportedName?: string): Promise<{ autoRemoved: boolean; reporters: number }> {
  // One report per reporter, reported person and room counts toward removal.
  const first = await store.add(`reported:${report.room}:${report.reported}:${report.reporter}`, 1, 24 * 3600);
  const reporters = first ? await store.incr(`reporters:${report.room}:${report.reported}`, 24 * 3600) : Number((await store.get<number>(`reporters:${report.room}:${report.reported}`)) ?? 1);
  let autoRemoved = false;
  const c = await updateCase(store, report.reported, (c) => {
    c.reports.push(report);
    c.name = reportedName ?? c.name;
    if (!c.rooms.includes(report.room)) c.rooms.push(report.room);
    c.status = 'open';
  });
  if (first && reporters === AUTO_REMOVE_REPORTS && !c.autoRemoved) {
    try {
      // Out of the room now; staff decide on a ban.
      await rest.participants.remove(report.room, report.reported);
      autoRemoved = true;
    } catch (err) {
      if (!notFound(err)) throw err;
    }
    await updateCase(store, report.reported, (c) => void (c.autoRemoved = { room: report.room, at: report.at }));
  }
  return { autoRemoved, reporters };
}

/** The blocklist entry of an identity, while it lasts. */
export async function blocked(store: Kv, identity: string, now = Date.now()): Promise<Block | null> {
  const b = await store.get<Block>(`blocked:${identity}`);
  return b && b.until > now ? b : null;
}

/** A staff decision on a case. */
export async function decide(store: Kv, rest: Rest, identity: string, decision: Decision, by: string, days: number, now = Date.now()): Promise<Case | null> {
  const c = await getCase(store, identity);
  if (!c) return null;
  const until = now + days * 86_400_000;

  if (decision === 'ban') {
    // purpleume:excerpt start
    // Your blocklist first: from now on the token route refuses this identity
    // for every room, even if the calls below fail.
    await store.set(`blocked:${identity}`, { until, reason: c.reports.at(-1)?.reason ?? 'report' } satisfies Block, days * 86_400);
    for (const room of c.rooms) {
      try {
        // Out of the room now, and the tokens they still hold do not let
        // them back in (`ban`). Their page gets `disconnected` with `kicked`;
        // the others see `participantLeft` with the reason `banned`.
        await rest.participants.remove(room, identity, { ban: true });
      } catch (err) {
        // not_found: they are not in that room any more.
        if (!notFound(err)) throw err;
      }
    }
    // purpleume:excerpt end
  }

  if (decision === 'warn') {
    for (const room of c.rooms) {
      try {
        // To that person only. Their page shows it as a warning from staff:
        // a message from your server arrives without `from`.
        await rest.rooms.sendMessage(room, { topic: 'warning', payload: 'A moderator reviewed reports about you. Please follow the rules of this room.', to: [identity] });
      } catch (err) {
        if (!notFound(err)) throw err;
      }
    }
  }

  return updateCase(store, identity, (c) => {
    c.decisions.push({ decision, by, at: now, ...(decision === 'ban' ? { until } : {}) });
    c.status = 'closed';
  });
}

/** Open cases first, then the most recent. */
export async function listCases(store: Kv): Promise<Case[]> {
  const ids = [...new Set(await store.list<string>('cases'))];
  const cases = (await Promise.all(ids.map((id) => getCase(store, id)))).filter((c): c is Case => !!c);
  return cases.sort((a, b) => (a.status === b.status ? (b.reports.at(-1)?.at ?? 0) - (a.reports.at(-1)?.at ?? 0) : a.status === 'open' ? -1 : 1));
}

/** From the webhook: a removal took effect. Only for people who have a case. */
export async function recordRemoval(store: Kv, identity: string, room: string, reason: string, at: number): Promise<boolean> {
  if (!(await getCase(store, identity))) return false;
  await updateCase(store, identity, (c) => void c.removals.push({ room, reason, at }));
  return true;
}
