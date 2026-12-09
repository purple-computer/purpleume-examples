// Classes without a database: a class is a random id, and its room is
// class-<id>. The students' link carries a key made from the id, and the
// counter device's link a code, each with the time it stops working. In your
// app, take the id from your class schedule and the end time from the slot.
import { randomBytes } from 'node:crypto';

import { mac, same } from './secret';

export const ID_RE = /^[0-9a-f]{10}$/;
/** The students' link works for this long after the class was opened. */
export const CLASS_SECONDS = 4 * 3600;
/** The counter device's link works for this long after it was made. */
export const COUNTER_SECONDS = 3 * 3600;

export const newClassId = () => randomBytes(5).toString('hex');
export const roomOf = (id: string) => `class-${id}`;

function sign(kind: string, id: string, seconds: number, now: number): string {
  const until = String(Math.floor(now / 1000) + seconds);
  return `${until}.${mac(kind, id, until)}`;
}
function check(kind: string, id: string, given: unknown, now: number): boolean {
  const m = typeof given === 'string' ? /^(\d{10})\.([\w-]{43})$/.exec(given) : null;
  return Boolean(m && Number(m[1]) * 1000 >= now && same(m[2], mac(kind, id, m[1])));
}

export const studentKey = (id: string, now = Date.now()) => sign('student', id, CLASS_SECONDS, now);
export const isStudentKey = (id: string, given: unknown, now = Date.now()) => check('student', id, given, now);
export const counterCode = (id: string, now = Date.now()) => sign('counter', id, COUNTER_SECONDS, now);
export const isCounterCode = (id: string, given: unknown, now = Date.now()) => check('counter', id, given, now);
