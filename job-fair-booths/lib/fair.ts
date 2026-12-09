// The fair's own state: the booths, the lines and the talks. None of it is
// purpleUMe's. A candidate gets a token only for a talk a recruiter started
// with them, and every talk has a room of its own.
import { kv, update, withLock } from './kv';
import { sessionOf } from './session';

/** The booths of the fair. Your database would hold these. */
export const BOOTHS = [
  { id: 'northwind', company: 'Northwind Robotics', roles: ['Embedded software intern', 'Test engineer'], minutes: 8 },
  { id: 'lumen', company: 'Lumen Health Data', roles: ['Data analyst', 'Backend developer'], minutes: 10 },
  { id: 'harbor', company: 'Harbor Logistics', roles: ['Operations trainee'], minutes: 5 },
  { id: 'aster', company: 'Aster Energy', roles: ['Field engineer', 'Graduate programme'], minutes: 8 },
] as const;
export type BoothId = (typeof BOOTHS)[number]['id'];
export const boothOf = (id: unknown) => BOOTHS.find((b) => b.id === id);

/** A candidate can stand in this many lines at a time. */
export const MAX_LINES = 3;

export type Candidate = { id: string; name: string; field: string };

export type Talk = {
  id: string;
  booth: BoothId;
  recruiter: string;
  recruiterName: string;
  candidate: string;
  candidateName: string;
  candidateField: string;
  /** One room per talk: `talk-<id>`. */
  room: string;
  startedAt: number;
  /** The booth's time limit: the talk is ended after this. */
  endsAt: number;
  endedAt?: number;
  notes: string;
};

export type Visitor = { role: 'candidate'; id: string } | { role: 'recruiter'; id: string; name: string; booth: BoothId };

export const candidateIdentity = (id: string) => `candidate-${id}`;
export const recruiterIdentity = (id: string) => `recruiter-${id}`;

export function visitorOf(request: Request): Visitor | null {
  return sessionOf<Visitor>(request);
}

export async function candidate(id: string): Promise<Candidate | null> {
  return kv().get<Candidate>(`candidate:${id}`);
}
export async function saveCandidate(c: Candidate): Promise<void> {
  await kv().set(`candidate:${c.id}`, c, 2 * 24 * 3600);
}

export async function line(booth: BoothId): Promise<string[]> {
  return (await kv().get<string[]>(`line:${booth}`)) ?? [];
}

/** Joins a booth's line; an error message when it cannot. */
export async function joinLine(booth: BoothId, id: string): Promise<string | null> {
  const lines = await Promise.all(BOOTHS.map((b) => line(b.id)));
  if ((await line(booth)).includes(id)) return null;
  if (lines.filter((l) => l.includes(id)).length >= MAX_LINES) return `you can stand in ${MAX_LINES} lines at a time`;
  await update<string[]>(kv(), `line:${booth}`, [], (l) => (l.includes(id) ? l : [...l, id]));
  return null;
}

export async function leaveLine(booth: BoothId, id: string): Promise<void> {
  await update<string[]>(kv(), `line:${booth}`, [], (l) => l.filter((x) => x !== id));
}

export async function talks(): Promise<Talk[]> {
  return (await kv().get<Talk[]>('talks')) ?? [];
}

export const open = (t: Talk) => t.endedAt === undefined;

/**
 * Call next: the first candidate in the booth's line who is not in a talk at
 * another booth. Those are skipped and keep their place. Null when nobody
 * can be called, or the recruiter is already in a talk.
 */
export async function callNext(recruiter: Extract<Visitor, { role: 'recruiter' }>, now = Date.now()): Promise<Talk | null> {
  const booth = boothOf(recruiter.booth)!;
  // One lock around the whole choice: two recruiters cannot call the same candidate.
  return withLock(kv(), 'call', async () => {
    const all = await talks();
    if (all.some((t) => open(t) && t.recruiter === recruiter.id)) return null;
    const busy = new Set(all.filter(open).map((t) => t.candidate));
    let pick: string | undefined;
    await update<string[]>(kv(), `line:${booth.id}`, [], (l) => {
      pick = l.find((id) => !busy.has(id));
      return pick ? l.filter((id) => id !== pick) : l;
    });
    const c = pick ? await candidate(pick) : null;
    if (!c) return null;
    const id = crypto.randomUUID();
    const talk: Talk = {
      id,
      booth: booth.id,
      recruiter: recruiter.id,
      recruiterName: recruiter.name,
      candidate: c.id,
      candidateName: c.name,
      candidateField: c.field,
      room: `talk-${id}`,
      startedAt: now,
      endsAt: now + booth.minutes * 60_000,
      notes: '',
    };
    await update<Talk[]>(kv(), 'talks', [], (list) => [...list, talk].slice(-500));
    return talk;
  });
}

/** Ends the talks that match and returns them as they were. */
export async function endTalks(match: (t: Talk) => boolean, now = Date.now()): Promise<Talk[]> {
  const ended: Talk[] = [];
  await update<Talk[]>(kv(), 'talks', [], (list) =>
    list.map((t) => {
      if (!open(t) || !match(t)) return t;
      ended.push(t);
      return { ...t, endedAt: now };
    }),
  );
  return ended;
}

export async function saveNotes(talkId: string, recruiterId: string, notes: string): Promise<boolean> {
  let saved = false;
  await update<Talk[]>(kv(), 'talks', [], (list) =>
    list.map((t) => {
      if (t.id !== talkId || t.recruiter !== recruiterId) return t;
      saved = true;
      return { ...t, notes };
    }),
  );
  return saved;
}

/** One line of text as typed: no control characters, at most `max` characters. */
export function clean(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}
