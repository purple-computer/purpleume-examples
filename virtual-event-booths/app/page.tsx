'use client';

import { useState } from 'react';

import type { Role } from '@/lib/program';
import { Conference } from './conference';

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

  if (me) return <Conference role={me.role} name={me.name} />;
  return (
    <main>
      <h1>DevConf Online</h1>
      <p>Talks on the main stage, sponsors in the expo hall.</p>
      <form action={join} className="join">
        <label>
          Your name <input id="name" name="name" required maxLength={40} autoComplete="name" />
        </label>
        <label>
          Speaker or staff passcode <input id="passcode" name="passcode" type="password" placeholder="leave empty to attend" />
        </label>
        <button id="join">Get your badge</button>
      </form>
      {error && <p role="alert">{error}</p>}
    </main>
  );
}
