'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

/** A name and a goal line, in place of your sign-in. */
export function SignIn() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [goal, setGoal] = useState('');
  const [note, setNote] = useState('');
  return (
    <form
      aria-label="Your name"
      onSubmit={async (e) => {
        e.preventDefault();
        const res = await fetch('/api/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, goal }) });
        if (!res.ok) return setNote((await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`);
        router.refresh();
      }}
    >
      <label>
        Your name <input id="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required />
      </label>
      <label>
        What you are working on <input id="goal" value={goal} onChange={(e) => setGoal(e.target.value)} maxLength={60} placeholder="chapter 4" />
      </label>
      <button id="start">Continue</button>
      {note && <p role="alert">{note}</p>}
    </form>
  );
}

export function SignOut() {
  const router = useRouter();
  return (
    <button
      onClick={async () => {
        await fetch('/api/session', { method: 'DELETE' });
        router.refresh();
      }}
    >
      Change
    </button>
  );
}
