import { redirect } from 'next/navigation';

import { getUser, signInAs, signOut } from '@/lib/session';
import { USERS, matchesOf } from '@/lib/users';

import { Phone } from './phone';

async function signIn(formData: FormData) {
  'use server';
  await signInAs(String(formData.get('user') ?? ''));
  redirect('/');
}

async function leave() {
  'use server';
  await signOut();
  redirect('/');
}

export default async function Home() {
  const me = await getUser();
  if (!me) {
    return (
      <main>
        <h1>Video call for a dating app</h1>
        {/* Stands in for your sign-in. Open a second browser window and sign in as the other person. */}
        <form action={signIn}>
          <label>
            Sign in as{' '}
            <select name="user" defaultValue={USERS[0].id}>
              {USERS.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </label>{' '}
          <button>Sign in</button>
        </form>
      </main>
    );
  }

  return (
    <main>
      <header>
        <h1>Hi, {me.name}</h1>
        <form action={leave}>
          <button>Sign out</button>
        </form>
      </header>
      <Phone matches={matchesOf(me.id)} />
    </main>
  );
}
