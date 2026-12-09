'use client';

import { useCallback, useEffect, useState } from 'react';

import type { CoachSlot } from '@/lib/views';

import { formatTime, zoneName } from '../call';

export default function CoachHome() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    void fetch('/api/coach/session')
      .then((res) => res.json())
      .then((body) => (body.error ? setError(body.error) : setSignedIn(body.signedIn)));
  }, []);

  async function signOut(): Promise<void> {
    await fetch('/api/coach/session', { method: 'DELETE' });
    setSignedIn(false);
  }

  return (
    <main>
      <h1>Coach</h1>
      {error && <p role="alert">{error}</p>}
      {signedIn === false && <SignIn onDone={() => setSignedIn(true)} />}
      {signedIn && (
        <>
          <Slots />
          <p className="footer">
            <button onClick={() => void signOut()}>Sign out</button>
          </p>
        </>
      )}
    </main>
  );
}

// A mock sign-in with one passcode (COACH_PASSCODE). Use your real
// sign-in instead.
function SignIn({ onDone }: { onDone: () => void }) {
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState('');
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const res = await fetch('/api/coach/session', {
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

function Slots() {
  const [slots, setSlots] = useState<CoachSlot[]>([]);
  const [start, setStart] = useState('');
  const [minutes, setMinutes] = useState('30');
  const [price, setPrice] = useState('30.00');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const res = await fetch('/api/coach/slots');
    const body = await res.json().catch(() => ({}));
    if (res.ok) setSlots(body.slots);
  }, []);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 20_000);
    return () => clearInterval(id);
  }, [load]);

  async function add(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setError('');
    const res = await fetch('/api/coach/slots', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      // datetime-local is this computer's local time; the server gets UTC.
      body: JSON.stringify({ start: new Date(start).toISOString(), minutes: Number(minutes), price: Math.round(Number(price) * 100) }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) setError(body.error ?? `The server answered ${res.status}.`);
    else setStart('');
    void load();
  }

  async function remove(id: string): Promise<void> {
    const res = await fetch(`/api/coach/slots/${id}`, { method: 'DELETE' });
    if (!res.ok) setError((await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`);
    void load();
  }

  return (
    <>
      <h2>Publish a slot</h2>
      <form onSubmit={add} className="add-slot">
        <label>
          Start <input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} required />
        </label>{' '}
        <label>
          Minutes <input type="number" min={15} max={120} step={5} value={minutes} onChange={(e) => setMinutes(e.target.value)} required />
        </label>{' '}
        <label>
          Price <input type="number" min={0.5} max={1000} step={0.01} value={price} onChange={(e) => setPrice(e.target.value)} required />
        </label>{' '}
        <button>Publish</button>
        {error && <p role="alert">{error}</p>}
      </form>

      <h2>Your slots</h2>
      <p className="note">Times are in your time zone, {zoneName()}.</p>
      {slots.length === 0 && <p>No slots yet.</p>}
      <ul className="slots">
        {slots.map((slot) => (
          <li key={slot.id}>
            <span>
              {formatTime(slot.start)}, {Math.round((slot.end - slot.start) / 60_000)} minutes,{' '}
              {new Intl.NumberFormat([], { style: 'currency', currency: slot.currency }).format(slot.price / 100)}:{' '}
            </span>
            {!slot.booking && (
              <>
                free <button onClick={() => void remove(slot.id)}>Remove</button>
              </>
            )}
            {slot.booking?.status === 'pending' && <>{slot.booking.clientName} is paying</>}
            {slot.booking?.status === 'paid' && (
              <>
                booked by {slot.booking.clientName} <a href={`/coach/booking/${slot.booking.id}`}>Open</a>
              </>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
