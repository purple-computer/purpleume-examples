import { useState, type FormEvent } from 'react';
import type { GetServerSideProps } from 'next';
import Link from 'next/link';
import { useRouter } from 'next/router';

import { getUser } from '@/lib/session';

type Props = { name: string | null };

export const getServerSideProps: GetServerSideProps<Props> = async ({ req }) => ({
  props: { name: getUser(req)?.name ?? null },
});

export default function Home({ name }: Props) {
  const router = useRouter();
  const [error, setError] = useState('');
  // Where the room page sent a signed-out visitor, if it did.
  const next = typeof router.query.next === 'string' && router.query.next.startsWith('/room/') ? router.query.next : null;

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: form.get('name'), passcode: form.get('passcode') }),
    });
    if (!res.ok) return setError((await res.json().catch(() => ({}))).error ?? `HTTP ${res.status}`);
    if (next) await router.push(next);
    else router.replace(router.asPath);
  }

  function open(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const room = String(new FormData(event.currentTarget).get('room') ?? '').trim().toLowerCase();
    void router.push(`/room/${encodeURIComponent(room)}`);
  }

  async function signOut() {
    await fetch('/api/logout', { method: 'POST' });
    router.replace('/');
  }

  if (!name) {
    return (
      <>
        <h1>purpleUMe with the Pages Router</h1>
        <form key="sign-in" onSubmit={signIn}>
          <label>
            Your name <input id="name" name="name" required maxLength={40} autoComplete="nickname" />
          </label>
          <label>
            Passcode <input id="passcode" name="passcode" type="password" required />
          </label>
          <button id="sign-in">Sign in</button>
        </form>
        {error && <p role="alert">{error}</p>}
      </>
    );
  }

  // The key: without it React keeps the input of the sign-in form, with the name in it.
  return (
    <>
      <h1>Hello, {name}</h1>
      <form key="open" onSubmit={open}>
        <label>
          Room <input id="room" name="room" required pattern="[a-z0-9][a-z0-9\-]{2,39}" defaultValue="lobby" autoComplete="off" />
        </label>
        <button id="open">Open the room</button>
      </form>
      <p>
        <Link href="/history">Call history</Link> · <button className="link" onClick={signOut}>Sign out</button>
      </p>
    </>
  );
}
