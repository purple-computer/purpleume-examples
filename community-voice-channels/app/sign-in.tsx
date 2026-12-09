'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

import { post } from './post';

export function SignIn() {
  const router = useRouter();
  const [error, setError] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      await post('/api/session', { name: form.get('name'), passcode: form.get('passcode') || undefined });
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <form onSubmit={submit}>
      <label>
        Name <input id="name" name="name" maxLength={32} required />
      </label>
      <label>
        Moderator passcode (optional) <input id="passcode" name="passcode" type="password" />
      </label>
      <button id="sign-in">Sign in</button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
