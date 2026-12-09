// For server components: whether the request carries the host's cookie.
import { cookies } from 'next/headers';

import { HOST_COOKIE, isHostValue } from './host';

export async function currentHost(): Promise<boolean> {
  return isHostValue((await cookies()).get(HOST_COOKIE)?.value);
}
