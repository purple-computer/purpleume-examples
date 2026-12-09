// Lessons without a database: a lesson is a random id, and its room is
// lesson-<id>. The student's link carries a key made from the id, and the
// phone's link a code, each with the time it stops working. In your app, take
// the id from your bookings and the end time from the booked slot.
import { randomBytes } from 'node:crypto';

import { mac, same } from './secret';

export const ID_RE = /^[0-9a-f]{10}$/;
/** The student's link works for this long after the lesson was opened. */
export const LESSON_SECONDS = 3 * 3600;
/** The phone's link works for this long after it was made: the length of a lesson. */
export const PHONE_SECONDS = 2 * 3600;

export const newLessonId = () => randomBytes(5).toString('hex');
export const roomOf = (id: string) => `lesson-${id}`;

function sign(kind: string, id: string, seconds: number, now: number): string {
  const until = String(Math.floor(now / 1000) + seconds);
  return `${until}.${mac(kind, id, until)}`;
}
function check(kind: string, id: string, given: unknown, now: number): boolean {
  const m = typeof given === 'string' ? /^(\d{10})\.([\w-]{43})$/.exec(given) : null;
  return Boolean(m && Number(m[1]) * 1000 >= now && same(m[2], mac(kind, id, m[1])));
}

export const studentKey = (id: string, now = Date.now()) => sign('student', id, LESSON_SECONDS, now);
export const isStudentKey = (id: string, given: unknown, now = Date.now()) => check('student', id, given, now);
export const phoneCode = (id: string, now = Date.now()) => sign('phone', id, PHONE_SECONDS, now);
export const isPhoneCode = (id: string, given: unknown, now = Date.now()) => check('phone', id, given, now);
