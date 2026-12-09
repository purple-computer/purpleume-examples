'use client';

// The clinic: sign in, create visits, see who is waiting and for how long,
// Admit, Join and End visit.
import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';

import { fetchJson } from '../fetch-json';

type Row = { id: string; status: 'open' | 'waiting' | 'admitted' | 'ended'; name?: string; createdAt: number; waitingSince?: number; admittedAt?: number; endedAt?: number; roomStartedAt?: number; roomFinishedAt?: number; path: string };

const time = (t?: number) => (t ? new Date(t).toLocaleTimeString() : '');

export default function Clinic() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [visits, setVisits] = useState<Row[]>([]);
  const [now, setNow] = useState(0);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    try {
      const answer = await fetchJson<{ visits: Row[]; now: number }>('/api/clinic/visits');
      setVisits(answer.visits);
      setNow(answer.now);
      setSignedIn(true);
    } catch (err) {
      if ((err as { status?: number }).status === 401) setSignedIn(false);
      else setError((err as Error).message);
    }
  }, []);

  // The list is asked for every three seconds while the page is open.
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 3000);
    return () => clearInterval(timer);
  }, [refresh]);

  const act = (path: string) => async () => {
    try {
      await fetchJson(path, { method: 'POST' });
      setError('');
    } catch (err) {
      setError((err as Error).message);
    }
    await refresh();
  };

  if (signedIn === null) return <main>Loading...</main>;
  if (!signedIn) return <SignIn onDone={refresh} />;
  return (
    <main className="wide">
      <h1>Clinic</h1>
      <p className="controls">
        <button id="new-visit" onClick={act('/api/clinic/visits')}>
          New visit
        </button>
        <button onClick={async () => (await fetchJson('/api/clinic/sign-out', { method: 'POST' }), setSignedIn(false))}>Sign out</button>
      </p>
      {error && <p role="alert">{error}</p>}
      <table>
        <thead>
          <tr>
            <th>Patient link</th>
            <th>Patient</th>
            <th>Status</th>
            <th>Times</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {visits.map((v) => (
            <tr key={v.id} data-visit={v.id} data-status={v.status}>
              <td>
                <input readOnly className="link" value={typeof location === 'undefined' ? v.path : `${location.origin}${v.path}`} onFocus={(e) => e.target.select()} />
              </td>
              <td>{v.name ?? <span className="muted">not checked in</span>}</td>
              <td>
                {v.status}
                {v.status === 'waiting' && v.waitingSince && ` for ${Math.max(0, Math.round((now - v.waitingSince) / 60000))} min`}
              </td>
              <td className="muted">
                {v.admittedAt && `admitted ${time(v.admittedAt)} `}
                {v.roomStartedAt && `room started ${time(v.roomStartedAt)} `}
                {v.endedAt && `ended ${time(v.endedAt)} `}
                {v.roomFinishedAt && `room finished ${time(v.roomFinishedAt)}`}
              </td>
              <td className="controls">
                {v.status === 'waiting' && (
                  <button className="admit" onClick={act(`/api/clinic/visits/${v.id}/admit`)}>
                    Admit
                  </button>
                )}
                {v.status !== 'ended' && (
                  <>
                    <Link className="join" href={`/clinic/visit/${v.id}`}>
                      Join
                    </Link>
                    <button className="end" onClick={act(`/api/clinic/visits/${v.id}/end`)}>
                      End visit
                    </button>
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {visits.length === 0 && <p className="muted">No visits yet. Press New visit and send the link to the patient.</p>}
    </main>
  );
}

function SignIn({ onDone }: { onDone: () => Promise<void> }) {
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      await fetchJson('/api/clinic/sign-in', { body: { passcode } });
      await onDone();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <main>
      <h1>Clinic sign-in</h1>
      <form onSubmit={submit}>
        <label>
          Passcode
          <input id="passcode" type="password" value={passcode} onChange={(e) => setPasscode(e.target.value)} required />
        </label>
        <button id="sign-in">Sign in</button>
      </form>
      {error && <p role="alert">{error}</p>}
    </main>
  );
}
