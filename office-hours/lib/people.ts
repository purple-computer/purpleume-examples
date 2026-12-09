// Who is behind the signed cookie, and the identities in the room.
import { sessionOf } from './session';

export type Visitor = { role: 'student'; entry: string } | { role: 'teacher' };

export const TEACHER_IDENTITY = 'teacher';
export const studentIdentity = (entryId: string) => `student-${entryId}`;

export function visitorOf(request: Request): Visitor | null {
  return sessionOf<Visitor>(request);
}

/** A short question as typed: one line, at most 200 characters. */
export function cleanQuestion(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
}
