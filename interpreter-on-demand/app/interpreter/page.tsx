import { cookies } from 'next/headers';

import { personOf, SESSION_COOKIE } from '@/lib/interpreter-session';

import { Console, SignIn } from './console';

export const dynamic = 'force-dynamic';

// The interpreters' console: be available for your language pairs, accept a request, join the call.
export default async function InterpreterPage() {
  const who = personOf((await cookies()).get(SESSION_COOKIE)?.value);
  return (
    <main>
      <h1>Interpreter console</h1>
      {who ? <Console /> : <SignIn />}
    </main>
  );
}
