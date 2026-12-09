// Whether the signed-in teacher is looking at a server component.
import { cookies } from 'next/headers';

import { COOKIE, isTeacherValue } from './session';

export async function teacherSignedIn(): Promise<boolean> {
  return isTeacherValue((await cookies()).get(COOKIE)?.value);
}
