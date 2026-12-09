'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

import { post } from './post';

export function SignIn() {
  const router = useRouter();
  const [error, setError] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    try {
      await post('/api/session', { passcode: new FormData(e.currentTarget).get('passcode') });
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <form onSubmit={submit}>
      <label>
        Host passcode <input id="passcode" name="passcode" type="password" required />
      </label>
      <button id="sign-in">Sign in to host</button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

export function StartTalk() {
  const router = useRouter();
  const [error, setError] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    try {
      const { page } = await post<{ page: string }>('/api/talks', { topic: new FormData(e.currentTarget).get('topic') });
      router.push(page);
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <form onSubmit={submit}>
      <label>
        Topic <input id="topic" name="topic" maxLength={80} required />
      </label>
      <button id="start">Start a talk</button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
