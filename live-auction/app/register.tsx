'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

/** Stands in for your bidder registration. */
export function Register() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  return (
    <form
      aria-label="Register to bid"
      onSubmit={async (e) => {
        e.preventDefault();
        const res = await fetch('/api/bidder', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
        if (!res.ok) return setNote((await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`);
        router.refresh();
      }}
    >
      <label>
        Your name <input id="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required />
      </label>
      <button id="register">Register to bid</button>
      {note && <p role="alert">{note}</p>}
    </form>
  );
}
