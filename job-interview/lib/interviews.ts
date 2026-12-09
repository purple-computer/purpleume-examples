// Interviews, their scorecards and recordings, in the KV store (lib/kv.ts).
import { randomBytes } from 'node:crypto';

import type { Kv } from './kv';
import { mac, same } from './secret';

export const CRITERIA = ['Communication', 'Problem solving', 'Role knowledge', 'Collaboration'] as const;
export type Criterion = (typeof CRITERIA)[number];

export interface Scorecard {
  name: string;
  /** 1 to 5 per criterion; missing until scored. */
  scores: Partial<Record<Criterion, number>>;
  notes: string;
  updatedAt: number;
}

export type RecordingState = 'off' | 'starting' | 'recording' | 'done' | 'failed';

export interface Interview {
  id: string;
  /** interview-<id>: from the record, never from the browser. */
  room: string;
  candidateName: string;
  position: string;
  createdAt: number;
  /** When the candidate agreed to be recorded. */
  consentAt: number | null;
  recording: { state: RecordingState; files: string[]; error?: string };
  finishedAt: number | null;
  /** By interviewer identity. */
  scorecards: Record<string, Scorecard>;
}

export const ID_RE = /^[0-9a-f]{10}$/;
const key = (id: string) => `interview:${id}`;

export function newInterview(candidateName: string, position: string, now = Date.now()): Interview {
  const id = randomBytes(5).toString('hex');
  return { id, room: `interview-${id}`, candidateName, position, createdAt: now, consentAt: null, recording: { state: 'off', files: [] }, finishedAt: null, scorecards: {} };
}

export async function getInterview(kv: Kv, id: string): Promise<Interview | null> {
  return ID_RE.test(id) ? kv.get<Interview>(key(id)) : null;
}

export async function save(kv: Kv, interview: Interview): Promise<void> {
  await kv.set(key(interview.id), interview);
  await kv.set(`room:${interview.room}`, interview.id);
}

export async function create(kv: Kv, interview: Interview): Promise<void> {
  await save(kv, interview);
  await kv.push('interviews', interview.id, 200);
}

export async function list(kv: Kv): Promise<Interview[]> {
  const ids = await kv.list<string>('interviews');
  return (await Promise.all(ids.map((id) => getInterview(kv, id)))).filter((i): i is Interview => i !== null);
}

export async function interviewOfRoom(kv: Kv, room: string): Promise<Interview | null> {
  const id = await kv.get<string>(`room:${room}`);
  return id ? getInterview(kv, id) : null;
}

/** The secret of the candidate's link. Only the server can make it; it is not stored. */
export const candidateKey = (interview: Pick<Interview, 'id'>) => mac('candidate', interview.id);
export const isCandidateKey = (interview: Pick<Interview, 'id'>, given: unknown) => typeof given === 'string' && same(given, candidateKey(interview));

/** A scorecard from the browser, checked: known criteria, whole scores 1 to 5, notes up to 5,000 characters. */
export function cleanScorecard(input: unknown, name: string, now = Date.now()): Scorecard | null {
  if (typeof input !== 'object' || input === null) return null;
  const { scores, notes } = input as { scores?: unknown; notes?: unknown };
  if (typeof notes !== 'string' || notes.length > 5000 || typeof scores !== 'object' || scores === null) return null;
  const clean: Partial<Record<Criterion, number>> = {};
  for (const [k, v] of Object.entries(scores)) {
    if (!CRITERIA.includes(k as Criterion) || !Number.isInteger(v) || (v as number) < 1 || (v as number) > 5) return null;
    clean[k as Criterion] = v as number;
  }
  return { name, scores: clean, notes, updatedAt: now };
}

/** The average of each criterion over the interviewers who scored it. */
export function summary(interview: Interview): Record<Criterion, { average: number | null; count: number }> {
  const out = {} as Record<Criterion, { average: number | null; count: number }>;
  for (const c of CRITERIA) {
    const given = Object.values(interview.scorecards)
      .map((s) => s.scores[c])
      .filter((v): v is number => v !== undefined);
    out[c] = { average: given.length ? Math.round((given.reduce((a, b) => a + b, 0) / given.length) * 10) / 10 : null, count: given.length };
  }
  return out;
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
export function cleanText(value: unknown, max: number): string | null {
  const text = typeof value === 'string' ? value.trim() : '';
  return text && [...text].length <= max && !CONTROL.test(text) ? text : null;
}
