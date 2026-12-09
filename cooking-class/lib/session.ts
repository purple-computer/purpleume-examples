// Two signed cookies. The instructor's, from INSTRUCTOR_PASSCODE: a stand-in
// for your sign-in. The student's, made when they enter their name on the
// class link: it holds the class, the identity the server picked and the
// name, so the browser never chooses its own identity.
import { randomBytes } from 'node:crypto';

import { ConfigError } from './errors';
import { mac, same } from './secret';

export const INSTRUCTOR_COOKIE = 'cooking-class-instructor';
export const STUDENT_COOKIE = 'cooking-class-student';
const SESSION_SECONDS = 12 * 3600;

export function passcodeOk(given: unknown): boolean {
  const want = process.env.INSTRUCTOR_PASSCODE ?? '';
  if (want.length < 12) throw new ConfigError('Set INSTRUCTOR_PASSCODE (12 or more characters, see .env.example).');
  return typeof given === 'string' && same(mac('pass', given), mac('pass', want));
}

export function instructorValue(now = Date.now()): string {
  const until = Math.floor(now / 1000) + SESSION_SECONDS;
  return `instructor.${until}.${mac('instructor', String(until))}`;
}

export function isInstructorValue(value: string | undefined, now = Date.now()): boolean {
  const m = value?.match(/^instructor\.(\d+)\.([\w-]{43})$/);
  return Boolean(m && Number(m[1]) * 1000 >= now && same(m[2], mac('instructor', m[1])));
}

export type Student = { classId: string; identity: string; name: string };

export function studentValue(classId: string, name: string, now = Date.now()): string {
  const s: Student & { exp: number } = { classId, identity: `student-${randomBytes(4).toString('hex')}`, name, exp: Math.floor(now / 1000) + SESSION_SECONDS };
  const data = Buffer.from(JSON.stringify(s)).toString('base64url');
  return `${data}.${mac('student', data)}`;
}

export function studentOf(value: string | undefined, now = Date.now()): Student | null {
  const m = value?.match(/^([\w-]+)\.([\w-]{43})$/);
  if (!m || !same(m[2], mac('student', m[1]))) return null;
  const s = JSON.parse(Buffer.from(m[1], 'base64url').toString()) as Student & { exp: number };
  return s.exp * 1000 >= now ? { classId: s.classId, identity: s.identity, name: s.name } : null;
}

export function cookieHeader(name: string, value: string): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_SECONDS}${secure}`;
}

export function cookieOf(request: Request, name: string): string | undefined {
  return (request.headers.get('cookie') ?? '')
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

export const isInstructor = (request: Request) => isInstructorValue(cookieOf(request, INSTRUCTOR_COOKIE));

/** A display name: trimmed, without control characters, at most 40 characters. */
export function cleanName(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 40);
}
