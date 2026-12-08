'use client';

import { useEffect, useState } from 'react';

import { money } from './reading';

type Status = { readerAvailable: boolean; pricePerMinute: number; currency: string; choices: number[] };

export default function Home() {
  const [status, setStatus] = useState<Status | null>(null);
  const [name, setName] = useState('');
  const [minutes, setMinutes] = useState(10);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function load(): Promise<void> {
    const res = await fetch('/api/status');
    const body = await res.json().catch(() => ({}));
    if (res.ok) setStatus(body);
    else setError(body.error ?? `The server answered ${res.status}.`);
  }

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 10_000);
    return () => clearInterval(id);
  }, []);

  async function start(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setBusy(true);
    setError('');
    const res = await fetch('/api/readings', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, minutes }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok) {
      // To Stripe Checkout. Stripe sends the client back to /reading/<id>.
      window.location.assign(body.checkoutUrl);
      return;
    }
    setBusy(false);
    setError(body.error ?? `The server answered ${res.status}.`);
    void load();
  }

  return (
    <main>
      <h1>Video reading</h1>
      {error && <p role="alert">{error}</p>}
      {!status && !error && <p>Loading...</p>}
      {status && (
        <>
          <p>
            {money(status.pricePerMinute, status.currency)} a minute. You choose the longest the reading may last; Stripe holds that amount on your card, and after
            the reading you are charged only for the minutes you and the reader were both in the call. The first 30 seconds are free.
          </p>
          {!status.readerAvailable && <p className="note">The reader is not available right now. This page checks again every few seconds.</p>}
          <form onSubmit={start} className="book">
            <label>
              Your name <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required />
            </label>{' '}
            <label>
              Up to{' '}
              <select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
                {status.choices.map((m) => (
                  <option key={m} value={m}>
                    {m} minutes ({money(m * status.pricePerMinute, status.currency)})
                  </option>
                ))}
              </select>
            </label>{' '}
            <button disabled={busy || !name.trim() || !status.readerAvailable}>{busy ? 'Opening the payment...' : 'Continue to payment'}</button>
          </form>
        </>
      )}
      <p className="footer">
        <a href="/reader">Reader sign-in</a>
      </p>
    </main>
  );
}
