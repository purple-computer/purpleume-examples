'use client';

// The members' session calendar. Join opens ten minutes before the start; the
// token route checks the same.
import Link from 'next/link';
import { useEffect, useState } from 'react';

import { fetchJson } from './fetch-json';

type Me = { name: string; active: boolean; now: number; sessions: { id: string; title: string; start: number; minutes: number; door: 'not_yet' | 'open' | 'over' }[] };

export default function Calendar() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [error, setError] = useState('');

  useEffect(() => {
    const load = () =>
      fetchJson<Me>('/api/me')
        .then(setMe)
        .catch((err: Error & { status?: number }) => (err.status === 401 ? setMe(null) : setError(err.message)));
    void load();
    // The Join buttons open by themselves: the calendar is asked again every 30 seconds.
    const timer = setInterval(load, 30_000);
    return () => clearInterval(timer);
  }, []);

  if (me === undefined) return <main>Loading...</main>;
  if (me === null)
    return (
      <main>
        <h1>Online salon</h1>
        <p>Open the member link you were sent to see the live sessions.</p>
      </main>
    );
  return (
    <main>
      <h1>Live sessions</h1>
      <p>Hello, {me.name}.</p>
      {!me.active && <p className="warn">Your membership has ended. Renew it to join the sessions.</p>}
      {error && <p role="alert">{error}</p>}
      <ul className="sessions">
        {me.sessions.map((s) => (
          <li key={s.id} data-session={s.id}>
            <strong>{s.title}</strong> {new Date(s.start).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}, {s.minutes} min{' '}
            {me.active && s.door === 'open' ? (
              <Link className="join" href={`/s/${s.id}`}>
                Join
              </Link>
            ) : (
              <span className="muted">Join opens 10 minutes before the start</span>
            )}
          </li>
        ))}
      </ul>
      {me.sessions.length === 0 && <p className="muted">No sessions on the calendar.</p>}
    </main>
  );
}
