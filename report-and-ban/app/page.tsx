'use client';

import { useState } from 'react';

import { Call } from './call';

export default function Home() {
  const [room, setRoom] = useState<string | null>(null);
  const [error, setError] = useState('');

  async function join(form: FormData) {
    setError('');
    const res = await fetch('/api/join', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: form.get('name') }) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return setError(body.error ?? `The server answered ${res.status}.`);
    setRoom(String(form.get('room')));
  }

  if (room) return <Call room={room} onLeave={(why) => (setRoom(null), setError(why))} />;
  return (
    <main>
      <h1>Video rooms</h1>
      <form action={join} className="join">
        <label>
          Your name <input id="name" name="name" required maxLength={40} />
        </label>
        <label>
          Room <input id="room" name="room" required defaultValue="lobby" pattern="[a-z0-9][a-z0-9\-]{0,62}" />
        </label>
        <button id="join">Join</button>
      </form>
      {error && (
        <p role="alert" id="error">
          {error}
        </p>
      )}
      <p className="note">
        Staff: <a href="/review">review reports</a>
      </p>
    </main>
  );
}
