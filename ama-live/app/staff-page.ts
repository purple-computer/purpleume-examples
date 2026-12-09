import { cookies } from 'next/headers';

import { isStaffValue, STAFF_COOKIE } from '@/lib/staff';

/** For server components: whether the request carries the staff cookie. */
export async function signedIn(): Promise<boolean> {
  return isStaffValue((await cookies()).get(STAFF_COOKIE)?.value);
}
