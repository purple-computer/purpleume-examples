// For Server Components: the visitor's session from the request's cookies.
import { cookies } from 'next/headers';

import { COOKIE, unseal } from './session';
import type { Member } from './town-hall';

export async function currentMember(): Promise<Member | null> {
  return unseal<Member>((await cookies()).get(COOKIE)?.value);
}
