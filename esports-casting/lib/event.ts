// The event's own state: who is on the crew, and which match is on air.
// The identities tell the pages what each track is: `feed` is the game from
// OBS, `caster-1` and `caster-2` the commentators.
import { randomBytes } from 'node:crypto';

import { kv } from './kv';
import { sessionOf } from './session';

export const FEED_IDENTITY = 'feed';
export const CASTERS = ['caster-1', 'caster-2'] as const;
export type Caster = (typeof CASTERS)[number];
export type CrewRole = 'producer' | Caster;
export const isCaster = (v: unknown): v is Caster => CASTERS.includes(v as Caster);

export type Visitor = { role: 'crew'; as: CrewRole } | { role: 'viewer'; id: string };

/** The match on air: its name, and a room of its own. */
export type Match = { name: string; room: string; since: number };

export function visitorOf(request: Request): Visitor | null {
  return sessionOf<Visitor>(request);
}

export async function currentMatch(): Promise<Match | null> {
  return kv().get<Match>('match');
}

/** Points the event at a new match: a new room, so the previous series' room can be closed. */
export async function switchMatch(name: string, now = Date.now()): Promise<{ match: Match; previous: Match | null }> {
  const previous = await currentMatch();
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'match';
  const match: Match = { name, room: `match-${slug}-${randomBytes(4).toString('hex')}`, since: now };
  await kv().set('match', match);
  return { match, previous };
}

/** A line of text as typed: no control characters, at most `max` characters. */
export function clean(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}
