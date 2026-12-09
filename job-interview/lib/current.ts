// The signed-in interviewer in server components.
import { cookies } from 'next/headers';

import { COOKIE, interviewerFromValue, type Interviewer } from './session';

export async function currentInterviewer(): Promise<Interviewer | null> {
  return interviewerFromValue((await cookies()).get(COOKIE)?.value);
}
