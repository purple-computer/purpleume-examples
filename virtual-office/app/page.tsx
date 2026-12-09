import { cookies } from 'next/headers';

import { personOf, SESSION_COOKIE } from '@/lib/session';

import { Office } from './office';
import { SignIn } from './sign-in';

export const dynamic = 'force-dynamic';

// The floor plan: every team room with who is inside, and one click to drop in.
export default async function Home() {
  const who = personOf((await cookies()).get(SESSION_COOKIE)?.value);
  return (
    <main>
      <h1>Virtual office</h1>
      {who ? <Office me={who} /> : <SignIn />}
    </main>
  );
}
