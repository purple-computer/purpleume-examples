'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

import { post } from './types';

export function SignIn() {
  const router = useRouter();
  const [error, setError] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    try {
      await post('/api/staff', { passcode: new FormData(e.currentTarget).get('passcode') });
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
