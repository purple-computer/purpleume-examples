'use client';

import { useCallback, useEffect, useState } from 'react';

import type { Entry } from '@/lib/shared';
import { Passcode } from '../venue/passcode';

type Keepsake = { entries: Entry[]; watched: { household: string; names: string[]; firstJoined: number }[] };

// /keepsake: for the couple, during and after the day. Every guest book entry,
// the households who watched, and the button that ends the stream.
export default function KeepsakePage() {
  const [data, setData] = useState<Keepsake | null>(null);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    const res = await fetch('/api/keepsake');
    if (res.status === 403) return setSignedIn(false);
    setSignedIn(true);
    if (res.ok) setData(await res.json());
  }, []);
  useEffect(() => void load(), [load]);

  async function end() {
    if (!confirm('End the stream for every guest?')) return;
    const res = await fetch('/api/end', { method: 'POST' });
    const body = await res.json().catch(() => ({}));
    setNote(res.ok ? (body.closed ? 'The stream has ended.' : 'The stream was not running.') : (body.error ?? `The server answered ${res.status}.`));
  }

  if (signedIn === false) {
    return (
      <main>
        <h1>Keepsake</h1>
        <Passcode onSignedIn={load} />
      </main>
    );
  }
  return (
    <main>
      <h1>Keepsake</h1>
      <div className="controls">
        <button onClick={load}>Refresh</button>
        <button id="end" onClick={end}>
          End the stream
        </button>
      </div>
      {note && (
        <p className="note" role="status">
          {note}
        </p>
      )}
      <section className="guestbook">
        <h2>Guest book ({data?.entries.length ?? 0})</h2>
        <ol id="entries">
          {data?.entries.map((e) => (
            <li key={e.id}>
              {e.text}
              <div className="who">
                {e.names}, {e.household}, {new Date(e.at).toLocaleString()}
              </div>
            </li>
          ))}
        </ol>
      </section>
      <section>
        <h2>Who watched</h2>
        {data && data.watched.length === 0 && <p className="note">Nobody yet, or the webhook is not set up (see the README).</p>}
        <ul>
          {data?.watched.map((w) => (
            <li key={w.household}>
              {w.household}: {w.names.join('; ')}
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
