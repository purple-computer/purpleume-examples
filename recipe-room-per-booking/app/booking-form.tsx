'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

/** A client books the tutor: a start a few minutes from now and a length. */
export function BookingForm() {
  const router = useRouter();
  const [error, setError] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    // The browser turns the chosen time into UTC milliseconds; the server stores those.
    const startsAt = Date.now() + Number(f.get('inMinutes')) * 60_000;
    const res = await fetch('/api/bookings', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ startsAt, minutes: Number(f.get('minutes')) }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return setError(body.error ?? `The server answered ${res.status}.`);
    router.push(`/bookings/${body.id}`);
  }
  return (
    <form onSubmit={submit} className="controls">
      <label>
        Starts in
        <select name="inMinutes" defaultValue="0">
          <option value="0">now</option>
          <option value="5">5 minutes</option>
          <option value="15">15 minutes</option>
          <option value="60">1 hour</option>
          <option value="1440">1 day</option>
        </select>
      </label>
      <label>
        Length
        <select name="minutes" defaultValue="30">
          <option value="2">2 minutes (to try it)</option>
          <option value="15">15 minutes</option>
          <option value="30">30 minutes</option>
          <option value="60">60 minutes</option>
        </select>
      </label>
      <button>Book Tess</button>
      {error && <span role="alert">{error}</span>}
    </form>
  );
}
