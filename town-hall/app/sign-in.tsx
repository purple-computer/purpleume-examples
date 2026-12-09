'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

/** In place of your company sign-in: a name and the passcode of the role. */
export function SignIn() {
  const router = useRouter();
  const [role, setRole] = useState<'employee' | 'host'>('employee');
  const [name, setName] = useState('');
  const [passcode, setPasscode] = useState('');
  const [note, setNote] = useState('');
  return (
    <form
      aria-label="Sign in"
      onSubmit={async (e) => {
        e.preventDefault();
        const res = await fetch('/api/sign-in', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role, name, passcode }) });
        if (!res.ok) return setNote((await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`);
        router.refresh();
      }}
    >
      <label>
        <input type="radio" name="role" checked={role === 'employee'} onChange={() => setRole('employee')} /> Watch and ask questions
      </label>
      <label>
        <input id="role-host" type="radio" name="role" checked={role === 'host'} onChange={() => setRole('host')} /> Speak on stage
      </label>
      <label>
        Your name <input id="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required />
      </label>
      <label>
        Passcode <input id="passcode" type="password" value={passcode} onChange={(e) => setPasscode(e.target.value)} required />
      </label>
      <button id="sign-in">Enter</button>
      {note && <p role="alert">{note}</p>}
    </form>
  );
}

export function SignOut() {
  const router = useRouter();
  return (
    <button
      onClick={async () => {
        await fetch('/api/sign-in', { method: 'DELETE' });
        router.refresh();
      }}
    >
      Sign out
    </button>
  );
}
