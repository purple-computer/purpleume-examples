'use client';

// The parent's page: a countdown until the slot starts, then the meeting.
import { useEffect, useState } from 'react';

import { fetchJson } from '../../fetch-json';
import { clock, Meeting } from '../../meeting';

type Booking = { start: number; end: number; now: number; phase: 'early' | 'open' | 'over'; child?: string };

/** How often the wait screen asks, and for how long at most before it stops. */
const POLL_MS = 5000;
const WAIT_LIMIT_MS = 3 * 3600 * 1000;

export function Parent({ code }: { code: string }) {
  const [booking, setBooking] = useState<Booking | null>(null);
  const [ended, setEnded] = useState('');
  const [stopped, setStopped] = useState(false);
  const [round, setRound] = useState(0);
  const [, setTick] = useState(0);

  useEffect(() => {
    const until = Date.now() + WAIT_LIMIT_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let gone = false;
    async function ask() {
      try {
        const b = await fetchJson<Booking>(`/api/bookings/${code}`);
        if (gone) return;
        setBooking(b);
        if (b.phase !== 'early') return;
      } catch (err) {
        if ((err as { status?: number }).status === 404) return setEnded((err as Error).message);
      }
      if (gone) return;
      if (Date.now() > until) return setStopped(true);
      timer = setTimeout(ask, POLL_MS);
    }
    void ask();
    const second = setInterval(() => setTick((t) => t + 1), 1000);
    return () => {
      gone = true;
      clearTimeout(timer);
      clearInterval(second);
    };
  }, [code, round]);

  if (ended)
    return (
      <main>
        <p id="ended" role="status">
          {ended}
        </p>
      </main>
    );
  if (!booking) return <main>Loading...</main>;
  if (booking.phase === 'over')
    return (
      <main>
        <p id="ended">This slot is over.</p>
      </main>
    );
  if (booking.phase === 'open')
    return (
      <main className="wide">
        <h1>Meeting about {booking.child}</h1>
        <Meeting tokenPath={`/api/bookings/${code}/token`} end={booking.end} otherLabel="teacher" onEnded={setEnded} />
      </main>
    );
  const wait = Math.max(0, booking.start - booking.now);
  return (
    <main>
      <h1>Meeting about {booking.child}</h1>
      <p id="wait" className="notice" role="status">
        Your slot starts at {clock(booking.start)}. This page turns into the call when it does
        {wait < 3600_000 ? ` (in about ${Math.ceil(wait / 60000)} min)` : ''}. Keep it open.
      </p>
      {stopped && (
        <p className="warn">
          This page stopped checking. <button onClick={() => (setStopped(false), setRound((r) => r + 1))}>Check again</button>
        </p>
      )}
    </main>
  );
}
