'use client';

import { useState } from 'react';

import { LANGUAGES } from '@/lib/languages';
import { Exchange } from './exchange';

type Profile = { name: string; speaks: string; learns: string };

export default function Home() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState('');

  async function save(form: FormData) {
    setError('');
    const res = await fetch('/api/profile', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: form.get('name'), speaks: form.get('speaks'), learns: form.get('learns') }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return setError(body.error ?? `The server answered ${res.status}.`);
    setProfile(body.profile);
  }

  if (profile) return <Exchange profile={profile} onEdit={() => setProfile(null)} />;
  return (
    <main>
      <h1>Language exchange</h1>
      <p>You teach your language for half the session and practise the one you are learning for the other half.</p>
      <form action={save} className="profile">
        <label>
          Your name <input id="name" name="name" required maxLength={40} />
        </label>
        <label>
          I speak <Select id="speaks" name="speaks" initial="ja" />
        </label>
        <label>
          I am learning <Select id="learns" name="learns" initial="en" />
        </label>
        <button id="save">Find a partner</button>
      </form>
      {error && <p role="alert">{error}</p>}
    </main>
  );
}

function Select({ id, name, initial }: { id: string; name: string; initial: string }) {
  return (
    <select id={id} name={name} defaultValue={initial}>
      {Object.entries(LANGUAGES).map(([code, label]) => (
        <option key={code} value={code}>
          {label}
        </option>
      ))}
    </select>
  );
}
