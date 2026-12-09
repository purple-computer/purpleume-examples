'use client';

import { useEffect, useState } from 'react';

import type { PublicSlot } from '@/lib/views';

import { formatTime, zoneName } from './call';

export default function Home() {
  const [slots, setSlots] = useState<PublicSlot[] | null>(null);
  const [chosen, setChosen] = useState<PublicSlot | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function load(): Promise<void> {
    const res = await fetch('/api/slots');
    const body = await res.json().catch(() => ({}));
    if (res.ok) setSlots(body.slots);
    else setError(body.error ?? `The server answered ${res.status}.`);
  }

  useEffect(() => {
    void load();
  }, []);

  async function book(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!chosen) return;
    setBusy(true);
    setError('');
    const res = await fetch('/api/bookings', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ slotId: chosen.id, name }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok) {
      // To Stripe Checkout. Stripe sends the client back to /booking/<id>.
      window.location.assign(body.checkoutUrl);
      return;
    }
    setBusy(false);
    setError(body.error ?? `The server answered ${res.status}.`);
    setChosen(null);
    void load();
  }

  return (
    <main>
      <h1>Book a coaching session</h1>
      {error && <p role="alert">{error}</p>}
      {slots === null && !error && <p>Loading...</p>}
      {slots?.length === 0 && <p>No free times right now. Come back later.</p>}
      {slots && slots.length > 0 && <p className="note">Times are in your time zone, {zoneName()}.</p>}
      {slots && slots.length > 0 && (
        <ul className="slots">
          {slots.map((slot) => (
            <li key={slot.id}>
              <span>
                {formatTime(slot.start)}, {Math.round((slot.end - slot.start) / 60_000)} minutes, {price(slot.price, slot.currency)}
              </span>{' '}
              <button onClick={() => setChosen(slot)} disabled={busy}>
                Book
              </button>
            </li>
          ))}
        </ul>
      )}
      {chosen && (
        <form onSubmit={book} className="book">
          <p>
            {formatTime(chosen.start)}, {price(chosen.price, chosen.currency)}. You pay with Stripe on the next page.
          </p>
          <label>
            Your name <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required />
          </label>{' '}
          <button disabled={busy || !name.trim()}>{busy ? 'Opening the payment...' : 'Pay and book'}</button>{' '}
          <button type="button" onClick={() => setChosen(null)} disabled={busy}>
            Cancel
          </button>
        </form>
      )}
      <p className="footer">
        <a href="/coach">Coach sign-in</a>
      </p>
    </main>
  );
}

function price(cents: number, currency: string): string {
  return new Intl.NumberFormat([], { style: 'currency', currency }).format(cents / 100);
}
