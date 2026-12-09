// For Server Components: the visitor's session from the request's cookies.
import { cookies } from 'next/headers';

import type { Person } from './people';
import { COOKIE, unseal } from './session';

export async function currentPerson(): Promise<Person | null> {
  return unseal<Person>((await cookies()).get(COOKIE)?.value);
}
