// The visits: the app's own state, not purpleUMe's. The waiting room is the
// status `waiting`; a patient gets a token only once it is `admitted`.
import { randomBytes } from 'node:crypto';

import type { Kv } from './kv';

export type Status = 'open' | 'waiting' | 'admitted' | 'ended';

export interface Visit {
  id: string;
  status: Status;
  createdAt: number;
  /** The patient's identity, set by the first check-in. */
  patient?: string;
  name?: string;
  waitingSince?: number;
  admittedAt?: number;
  endedAt?: number;
  /** From the room.started and room.finished webhooks, when they are set up. */
  roomStartedAt?: number;
  roomFinishedAt?: number;
}

export type Refusal = 'missing' | 'taken' | 'ended' | 'not_waiting';
export type Result = { visit: Visit } | { error: Refusal };

/** A visit is forgotten 12 hours after it was created. */
export const VISIT_SECONDS = 12 * 3600;
/**
 * Seconds a token is valid for joining. People already in the visit stay; the
 * SDK asks for a new token through getToken when it reconnects.
 */
export const TOKEN_TTL = 600;
/** The clinic list shows the newest visits, at most this many. */
const LIST_MAX = 50;

const key = (id: string) => `visit:${id}`;

/** The room of a visit. Nobody types or sees it. */
export const roomOf = (id: string) => `visit-${id}`;
/** The visit of a room this app named, or null. */
export const visitOfRoom = (room: string) => room.match(/^visit-([0-9a-f]{24})$/)?.[1] ?? null;
export const isVisitId = (id: unknown): id is string => typeof id === 'string' && /^[0-9a-f]{24}$/.test(id);

export async function createVisit(kv: Kv, now: number): Promise<Visit> {
  const visit: Visit = { id: randomBytes(12).toString('hex'), status: 'open', createdAt: now };
  await save(kv, visit);
  const ids = (await kv.get<string[]>('visits')) ?? [];
  await kv.set('visits', [visit.id, ...ids].slice(0, LIST_MAX), VISIT_SECONDS);
  return visit;
}

export async function getVisit(kv: Kv, id: string): Promise<Visit | null> {
  return isVisitId(id) ? kv.get<Visit>(key(id)) : null;
}

export async function listVisits(kv: Kv): Promise<Visit[]> {
  const ids = (await kv.get<string[]>('visits')) ?? [];
  const visits = await Promise.all(ids.map((id) => getVisit(kv, id)));
  return visits.filter((v): v is Visit => v !== null);
}

async function save(kv: Kv, visit: Visit): Promise<void> {
  const left = Math.max(60, Math.ceil((visit.createdAt + VISIT_SECONDS * 1000 - Date.now()) / 1000));
  await kv.set(key(visit.id), visit, left);
}

/**
 * The patient arrives in the waiting room. The first patient to check in owns
 * the visit; the same patient may reload and check in again.
 */
export async function checkIn(kv: Kv, id: string, identity: string, name: string, now: number): Promise<Result> {
  const visit = await getVisit(kv, id);
  if (!visit) return { error: 'missing' };
  if (visit.status === 'ended') return { error: 'ended' };
  if (visit.patient && visit.patient !== identity) return { error: 'taken' };
  const next: Visit = { ...visit, patient: identity, name };
  if (visit.status === 'open') Object.assign(next, { status: 'waiting', waitingSince: now });
  await save(kv, next);
  return { visit: next };
}

/** Only a waiting visit can be admitted. */
export async function admit(kv: Kv, id: string, now: number): Promise<Result> {
  const visit = await getVisit(kv, id);
  if (!visit) return { error: 'missing' };
  if (visit.status !== 'waiting') return { error: 'not_waiting' };
  const next: Visit = { ...visit, status: 'admitted', admittedAt: now };
  await save(kv, next);
  return { visit: next };
}

/** An ended visit stays ended. */
export async function endVisit(kv: Kv, id: string, now: number): Promise<Result> {
  const visit = await getVisit(kv, id);
  if (!visit) return { error: 'missing' };
  if (visit.status === 'ended') return { visit };
  const next: Visit = { ...visit, status: 'ended', endedAt: now };
  await save(kv, next);
  return { visit: next };
}

/** Notes when purpleUMe saw the visit's room start or finish. */
export async function noteRoom(kv: Kv, id: string, field: 'roomStartedAt' | 'roomFinishedAt', at: number): Promise<boolean> {
  const visit = await getVisit(kv, id);
  if (!visit) return false;
  await save(kv, { ...visit, [field]: at });
  return true;
}

/** What the clinic page sees of a visit: not the patient's identity. */
export function forClinic(v: Visit) {
  const { patient: _patient, ...rest } = v;
  return { ...rest, path: `/visit/${v.id}` };
}
