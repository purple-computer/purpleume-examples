'use client';

import { useState } from 'react';

import type { Role } from '@/lib/shop';
import { Show } from './show';

export default function Home() {
  const [me, setMe] = useState<{ role: Role; name: string } | null>(null);
  const [error, setError] = useState('');

  async function join(form: FormData) {
    setError('');
    const res = await fetch('/api/join', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: form.get('name'), passcode: form.get('passcode') }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return setError(body.error ?? `The server answered ${res.status}.`);
    setMe(body);
  }

  if (me) return <Show role={me.role} name={me.name} />;
  return (
    <main>
      <h1>Live shopping</h1>
      <form action={join} className="join">
        <label>
          Your name <input id="name" name="name" required maxLength={40} autoComplete="name" />
        </label>
        <label>
          Host passcode <input id="passcode" name="passcode" type="password" placeholder="leave empty to watch" />
        </label>
        <button id="join">Join</button>
      </form>
      {error && <p role="alert">{error}</p>}
    </main>
  );
}
