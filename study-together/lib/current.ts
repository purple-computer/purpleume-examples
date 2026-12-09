// For Server Components: the visitor's session from the request's cookies.
import { cookies } from 'next/headers';

import { COOKIE, unseal } from './session';
import type { Student } from '../app/api/session/route';

export async function currentStudent(): Promise<Student | null> {
  return unseal<Student>((await cookies()).get(COOKIE)?.value);
}
