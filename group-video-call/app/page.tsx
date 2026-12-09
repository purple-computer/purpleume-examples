'use client';

import { useState } from 'react';

// Creates a meeting link. In your app this is a button for signed-in users;
// here the host passcode stands in for the sign-in.
export default function Home() {
  const [passcode, setPasscode] = useState('');
  const [path, setPath] = useState('');
  const [note, setNote] = useState('');

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setNote('');
    const res = await fetch('/api/meetings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passcode }) });
    const answer = await res.json().catch(() => ({}));
    if (!res.ok) return setNote(answer.error ?? `The server answered ${res.status}.`);
    setPath(answer.path);
  }

  return (
    <main>
      <h1>Meetings</h1>
      {path ? (
        <section aria-label="Your meeting">
          <p>Send this link to the people you want in the meeting:</p>
          <p>
            <a id="meeting-link" href={path}>
              {typeof window === 'undefined' ? path : new URL(path, window.location.href).href}
            </a>
          </p>
          <p>
            <a className="button" href={path}>
              Open the meeting
            </a>
          </p>
        </section>
      ) : (
        <form onSubmit={create} aria-label="New meeting">
          <label>
            Host passcode <input id="passcode" type="password" value={passcode} onChange={(e) => setPasscode(e.target.value)} required />
          </label>{' '}
          <button id="create">New meeting</button>
        </form>
      )}
      {note && <p role="alert">{note}</p>}
    </main>
  );
}
