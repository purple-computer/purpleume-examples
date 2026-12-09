'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

import { post } from './post';

export function HostSignIn() {
  const router = useRouter();
  const [error, setError] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    try {
      await post('/api/host', { passcode: new FormData(e.currentTarget).get('passcode') });
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <form onSubmit={(e) => void submit(e)}>
      <label>
        Passcode
        <input name="passcode" type="password" required />
      </label>
      <button>Sign in</button>
      {error && <span role="alert">{error}</span>}
    </form>
  );
}

export function StartCall() {
  const router = useRouter();
  async function start() {
    const { id, guestLink } = (await post('/api/calls')) as { id: string; guestLink: string };
    sessionStorage.setItem(`guest-link-${id}`, guestLink);
    router.push(`/host/${id}`);
  }
  return (
    <p className="controls">
      <button onClick={() => void start()}>Start a call</button>
    </p>
  );
}
