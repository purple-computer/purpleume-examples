// The teacher's signed cookie. Parents need no cookie: the random code of
// their booking link is what lets them in.
import { sessionOf } from './session';

export const TEACHER_COOKIE = 'ptm-teacher';
export const TEACHER_IDENTITY = 'teacher';

export function isTeacher(request: Request): boolean {
  return sessionOf<{ role: string }>(request, TEACHER_COOKIE)?.role === 'teacher';
}
