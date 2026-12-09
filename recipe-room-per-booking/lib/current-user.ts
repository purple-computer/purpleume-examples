// For server components: the signed-in user from the request's cookies.
import { cookies } from 'next/headers';

import { COOKIE, userFromValue } from './session';

export async function currentUser(): Promise<string | null> {
  return userFromValue((await cookies()).get(COOKIE)?.value);
}
