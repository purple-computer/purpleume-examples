'use client';

import { useRouter } from 'next/navigation';

import { USERS } from '@/lib/users';

/** "Sign in as" for the demo. Your app has its own sign-in page instead. */
export function SignIn() {
  const router = useRouter();
  async function signIn(userId: string) {
    await fetch('/api/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId }) });
    router.refresh();
  }
  return (
    <p className="controls">
      Sign in as
      {Object.entries(USERS).map(([id, name]) => (
        <button key={id} onClick={() => void signIn(id)}>
          {name}
        </button>
      ))}
    </p>
  );
}

export function SignOut() {
  const router = useRouter();
  return (
    <button
      onClick={async () => {
        await fetch('/api/session', { method: 'DELETE' });
        router.push('/');
        router.refresh();
      }}
    >
      Sign out
    </button>
  );
}
