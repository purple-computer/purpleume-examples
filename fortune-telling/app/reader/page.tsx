'use client';

import { useCallback, useEffect, useState } from 'react';

import type { ReaderListItem } from '@/lib/views';

export default function ReaderHome() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    void fetch('/api/reader/session')
      .then((res) => res.json())
      .then((body) => (body.error ? setError(body.error) : setSignedIn(body.signedIn)));
  }, []);

  async function signOut(): Promise<void> {
    await fetch('/api/reader/availability', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ available: false }) });
    await fetch('/api/reader/session', { method: 'DELETE' });
    setSignedIn(false);
  }

  return (
    <main>
      <h1>Reader</h1>
      {error && <p role="alert">{error}</p>}
      {signedIn === false && <SignIn onDone={() => setSignedIn(true)} />}
      {signedIn && (
        <>
          <Readings />
          <p className="footer">
            <button onClick={() => void signOut()}>Sign out</button>
          </p>
        </>
      )}
    </main>
  );
}

// A mock sign-in with one passcode (CONSULTANT_PASSCODE). Use your real
// sign-in instead.
function SignIn({ onDone }: { onDone: () => void }) {
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState('');
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const res = await fetch('/api/reader/session', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ passcode }),
        });
        const body = await res.json().catch(() => ({}));
        if (res.ok) onDone();
        else setError(body.error ?? `The server answered ${res.status}.`);
      }}
    >
      <label>
        Passcode <input type="password" value={passcode} onChange={(e) => setPasscode(e.target.value)} autoComplete="current-password" />
      </label>{' '}
      <button>Sign in</button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

function Readings() {
  const [readings, setReadings] = useState<ReaderListItem[]>([]);
  const [available, setAvailable] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch('/api/reader/readings');
    const body = await res.json().catch(() => ({}));
    if (res.ok) setReadings(body.readings);
  }, []);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 5000);
    return () => clearInterval(id);
  }, [load]);

  // While "Available" is on, the page tells the server every 10 seconds.
  // Closing the page stops it, and the server counts the reader as away 30
  // seconds later.
  useEffect(() => {
    const send = (on: boolean) =>
      fetch('/api/reader/availability', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ available: on }) });
    void send(available);
    if (!available) return;
    const id = setInterval(() => void send(true), 10_000);
    return () => clearInterval(id);
  }, [available]);

  const waiting = readings.filter((r) => r.status === 'authorized' && !r.ended);
  const done = readings.filter((r) => !(r.status === 'authorized' && !r.ended));

  return (
    <>
      <p>
        <label>
          <input type="checkbox" checked={available} onChange={(e) => setAvailable(e.target.checked)} /> Available for new readings
        </label>
      </p>
      <h2>Paid and waiting</h2>
      {waiting.length === 0 && <p>Nobody is waiting.</p>}
      <ul className="slots">
        {waiting.map((r) => (
          <li key={r.id}>
            {r.clientName}, up to {r.maxMinutes} minutes, since {new Date(r.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}{' '}
            <a href={`/reader/reading/${r.id}`}>Open</a>
          </li>
        ))}
      </ul>
      <h2>Earlier</h2>
      {done.length === 0 && <p>None yet.</p>}
      <ul className="slots">
        {done.map((r) => (
          <li key={r.id}>
            {r.clientName}: {r.status === 'charged' ? `${r.billedMinutes} min charged` : r.status === 'released' ? 'nothing charged' : 'ending'}{' '}
            <a href={`/reader/reading/${r.id}`}>Open</a>
          </li>
        ))}
      </ul>
    </>
  );
}
