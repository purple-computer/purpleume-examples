import Link from 'next/link';

import { auth } from '@/auth';
import { roomsOf } from '@/lib/access';

import { signOutAll } from './actions';
import { SignIn } from './sign-in';

export default async function Home({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const session = await auth();
  if (!session?.user) {
    return (
      <main>
        <h1>Video rooms behind Auth.js</h1>
        <SignIn redirectTo="/" failed={(await searchParams).error === 'signin'} />
      </main>
    );
  }
  const rooms = roomsOf(session.user.email);
  return (
    <main>
      <header>
        <h1>Video rooms behind Auth.js</h1>
        <form action={signOutAll}>
          <span id="me">{session.user.name ?? session.user.email}</span> <button id="sign-out">Sign out</button>
        </form>
      </header>
      <h2>Your rooms</h2>
      {rooms.length ? (
        <ul id="rooms">
          {rooms.map((r) => (
            <li key={r.id}>
              <Link href={`/rooms/${r.id}`}>{r.title}</Link> {r.publish ? '' : '(watch only)'}
            </li>
          ))}
        </ul>
      ) : (
        <p id="rooms">You have no room access yet.</p>
      )}
    </main>
  );
}
