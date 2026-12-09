import { cookies } from 'next/headers';

import { HOST_COOKIE, isHostValue } from '@/lib/host';

import { HostSignIn, StartCall } from './host-forms';

export const dynamic = 'force-dynamic';

// The host's page: start a call and send the guest the link.
export default async function Home() {
  const signedIn = isHostValue((await cookies()).get(HOST_COOKIE)?.value);
  return (
    <main>
      <h1>Video calls with an interpreter on demand</h1>
      <p>
        Start a call and send the link to the other person. Either of you can ask for an interpreter during the call. Interpreters sign in at <a href="/interpreter">/interpreter</a>.
      </p>
      {signedIn ? <StartCall /> : <HostSignIn />}
    </main>
  );
}
