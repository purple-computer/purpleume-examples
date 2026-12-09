'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';

type Tour = { id: string; title: string; start: number; tickets: { code: string; seat: number }[]; speakers: number[]; attendance: number };

// The museum's staff page: tours, their tickets, and the attendance.
export default function Guide() {
  const [list, setList] = useState<Tour[] | null>(null);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [title, setTitle] = useState('Impressionist rooms');
  const [start, setStart] = useState(() => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16));
  const [note, setNote] = useState('');

  const refresh = useCallback(async () => {
    const res = await fetch('/api/guide/tours');
    if (res.status === 403) return setSignedIn(false);
    if (res.ok) {
      setSignedIn(true);
      setList((await res.json()).tours);
    }
  }, []);
  useEffect(() => void refresh(), [refresh]);

  if (signedIn === false) return <SignIn onDone={refresh} />;
  if (!list) return <main>Loading...</main>;
  return (
    <main className="wide">
      <h1>Tours</h1>
      <form
        aria-label="New tour"
        onSubmit={async (e) => {
          e.preventDefault();
          const res = await fetch('/api/guide/tours', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title, start: new Date(start).getTime() }) });
          if (!res.ok) setNote((await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`);
          await refresh();
        }}
      >
        <label>
          Title <input id="title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} required />
        </label>
        <label>
          Start <input id="start" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} required />
        </label>
        <button id="create">Create the tour and its tickets</button>
        {note && <p role="alert">{note}</p>}
      </form>
      <ul id="tours">
        {list.map((t) => (
          <li key={t.id} data-tour={t.id}>
            <h2>
              {t.title} <span className="muted">{new Date(t.start).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</span>
            </h2>
            <p>
              <Link className="start" href={`/tour?id=${t.id}`}>
                Open the tour as the guide
              </Link>{' '}
              <span className="muted">
                Visitors so far (from webhooks): <span className="attendance">{t.attendance}</span>
              </span>
            </p>
            <p className="tickets">
              Tickets:{' '}
              {t.tickets.map((x) => (
                <code key={x.seat} className="ticket">
                  {x.code}
                </code>
              ))}
            </p>
          </li>
        ))}
      </ul>
    </main>
  );
}

function SignIn({ onDone }: { onDone: () => Promise<void> }) {
  const [passcode, setPasscode] = useState('');
  const [note, setNote] = useState('');
  return (
    <main>
      <h1>Guide sign-in</h1>
      {/* Stands in for the museum's staff sign-in. */}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const res = await fetch('/api/guide/sign-in', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passcode }) });
          if (!res.ok) return setNote((await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`);
          await onDone();
        }}
      >
        <label>
          Guide passcode <input id="passcode" type="password" value={passcode} onChange={(e) => setPasscode(e.target.value)} required />
        </label>
        <button id="sign-in">Sign in</button>
        {note && <p role="alert">{note}</p>}
      </form>
    </main>
  );
}
