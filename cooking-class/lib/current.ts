// Who is looking at a server component: the signed-in instructor, or the
// student who entered their name for this class.
import { cookies } from 'next/headers';

import { INSTRUCTOR_COOKIE, isInstructorValue, STUDENT_COOKIE, studentOf } from './session';

export async function instructorSignedIn(): Promise<boolean> {
  return isInstructorValue((await cookies()).get(INSTRUCTOR_COOKIE)?.value);
}

export async function studentName(classId: string): Promise<string | null> {
  const s = studentOf((await cookies()).get(STUDENT_COOKIE)?.value);
  return s && s.classId === classId ? s.name : null;
}
