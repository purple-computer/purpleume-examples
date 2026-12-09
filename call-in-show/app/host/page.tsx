import { cookies } from 'next/headers';

import { HOST_COOKIE, isHostValue } from '@/lib/host';

import { Console, SignIn } from './console';

export const dynamic = 'force-dynamic';

// The host's page: go live, see the line, put callers on air and drop them.
export default async function HostPage() {
  const signedIn = isHostValue((await cookies()).get(HOST_COOKIE)?.value);
  return (
    <main>
      <h1>Call-in show: host</h1>
      {signedIn ? <Console /> : <SignIn />}
    </main>
  );
}
