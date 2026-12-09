// The webinar's server-side rules: who is a presenter, the room, the stage.
import { timingSafeEqual } from 'node:crypto';

import type { Kv } from './kv';
import type { Role, StageQuestion } from './roles';

export interface Session {
  id: string;
  name: string;
  role: Role;
}

/** One room per deployment. Set WEBINAR_ROOM to run another webinar. */
export function roomName(): string {
  return process.env.WEBINAR_ROOM || 'webinar';
}

/**
 * True when the passcode is PRESENTER_PASSCODE. Without the variable, or with
 * one shorter than 12 characters, nobody can present.
 */
export function presenterPasscode(given: string): boolean {
  const want = process.env.PRESENTER_PASSCODE;
  if (!want || want.length < 12) {
    console.error('Set PRESENTER_PASSCODE to at least 12 characters (see .env.example).');
    return false;
  }
  const a = Buffer.from(given);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Wrong passcodes allowed per address in ten minutes. */
const TRIES = 10;

/** Counts a wrong passcode; true once an address has tried too often. */
export async function tooManyTries(store: Kv, ip: string): Promise<boolean> {
  const window = Math.floor(Date.now() / 600_000);
  return (await store.incr(`tries:${ip || 'unknown'}:${window}`, 600)) > TRIES;
}

/** The client's address as the hosting platform reports it ("" on your computer). */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  return forwarded ? forwarded.split(',')[0].trim() : '';
}

const STAGE_MAX = 50;

/** The questions on stage, newest first, with their vote counts. */
export async function stage(store: Kv): Promise<StageQuestion[]> {
  const list = await store.list<StageQuestion>(`stage:${roomName()}`);
  return Promise.all(list.map(async (q) => ({ ...q, votes: Number((await store.get<number>(`votes:${q.key}`)) ?? 0) })));
}

/** Puts a question on stage once; false when it was already there. */
export async function putOnStage(store: Kv, q: StageQuestion): Promise<boolean> {
  if (!(await store.add(`staged:${q.key}`, 1, 7 * 24 * 3600))) return false;
  await store.push(`stage:${roomName()}`, q, STAGE_MAX);
  return true;
}

/** Counts one vote per identity; returns the count, or null when this identity had voted already. */
export async function vote(store: Kv, key: string, identity: string): Promise<number | null> {
  if (!(await store.add(`voted:${key}:${identity}`, 1, 7 * 24 * 3600))) return null;
  return store.incr(`votes:${key}`);
}
