// A stand-in for your sign-in: the teacher types TEACHER_PASSCODE and gets a
// signed cookie. Replace it with your auth library's session.
import { ConfigError } from './errors';
import { mac, same } from './secret';

export const COOKIE = 'music-lessons-teacher';
const SESSION_SECONDS = 12 * 3600;

export function passcodeOk(given: unknown): boolean {
  const want = process.env.TEACHER_PASSCODE ?? '';
  if (want.length < 12) throw new ConfigError('Set TEACHER_PASSCODE (12 or more characters, see .env.example).');
  return typeof given === 'string' && same(mac('pass', given), mac('pass', want));
}

export function sessionValue(now = Date.now()): string {
  const until = Math.floor(now / 1000) + SESSION_SECONDS;
  return `teacher.${until}.${mac('session', String(until))}`;
}

export function cookieHeader(value: string): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_SECONDS}${secure}`;
}

export function isTeacherValue(value: string | undefined, now = Date.now()): boolean {
  const m = value?.match(/^teacher\.(\d+)\.([\w-]{43})$/);
  return Boolean(m && Number(m[1]) * 1000 >= now && same(m[2], mac('session', m[1])));
}

/** Whether a request comes from the signed-in teacher. */
export function isTeacher(request: Request): boolean {
  const value = (request.headers.get('cookie') ?? '')
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  return isTeacherValue(value);
}
