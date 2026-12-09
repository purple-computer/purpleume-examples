'use client';

import { useState } from 'react';

import { Watch } from '../../watch';

// Asks once who is watching. The server checks the code and sets the session.
export function Invitation({ code }: { code: string }) {
  const [guest, setGuest] = useState<{ household: string; names: string } | null>(null);
  const [error, setError] = useState('');

  async function open(form: FormData) {
    setError('');
    const res = await fetch('/api/invite', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, names: form.get('names') }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return setError(body.error ?? `The server answered ${res.status}.`);
    setGuest(body);
  }

  if (guest) return <Watch household={guest.household} names={guest.names} />;
  return (
    <main>
      <h1>Welcome to our wedding</h1>
      <form action={open} className="form">
        <label>
          Who is watching? <input id="names" name="names" required maxLength={80} placeholder="Grandma Rosa and Uncle Tom" />
        </label>
        <button id="open">Watch the ceremony</button>
      </form>
      {error && <p role="alert" className="note">{error}</p>}
    </main>
  );
}
