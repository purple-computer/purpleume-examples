'use client';

import { useState } from 'react';

import { ChatRoom } from './chat-room';

export default function Home() {
  const [me, setMe] = useState<{ name: string } | null>(null);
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

  if (me) return <ChatRoom name={me.name} />;
  return (
    <main>
      <h1>Team room with an assistant</h1>
      <form action={join} className="join">
        <label>
          Your name <input id="name" name="name" required maxLength={40} autoComplete="name" />
        </label>
        <label>
          Team passcode <input id="passcode" name="passcode" type="password" required />
        </label>
        <button id="join">Join</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
    </main>
  );
}
