'use client';

// The teacher: the evening's list, the current family in the call, and Next.
// While this page is open it runs the tick that warns and closes on time.
import { useCallback, useEffect, useState, type FormEvent } from 'react';

import { fetchJson } from '../fetch-json';
import { clock, Meeting } from '../meeting';

type Row = { id: string; start: number; end: number; phase: 'early' | 'open' | 'over'; booking: { parentName: string; childName: string } | null };
type Evening = { now: number; current: string | null; next: string | null; slots: Row[] };

export default function Teacher() {
  const [evening, setEvening] = useState<Evening | null | undefined>(undefined);
  const [error, setError] = useState('');
  const [left, setLeft] = useState('');
  const [leftSlot, setLeftSlot] = useState('');

  const refresh = useCallback(async () => {
    try {
      setEvening(await fetchJson<Evening>('/api/teacher/slots'));
    } catch (err) {
      if ((err as { status?: number }).status === 401) setEvening(null);
      else setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const list = setInterval(() => void refresh(), 5000);
    // The warnings and the closing, on time while this page is open.
    const tick = setInterval(() => void fetchJson('/api/teacher/tick', { method: 'POST' }).catch(() => {}), 15000);
    return () => (clearInterval(list), clearInterval(tick));
  }, [refresh]);

  async function next() {
    try {
      await fetchJson('/api/teacher/next', { method: 'POST' });
      setLeft('');
    } catch (err) {
      setError((err as Error).message);
    }
    await refresh();
  }

  if (evening === undefined) return <main>Loading...</main>;
  if (evening === null) return <SignIn onDone={refresh} />;
  const current = evening.slots.find((s) => s.id === evening.current);
  return (
    <main className="wide">
      <h1>Parent-teacher meetings</h1>
      <div className="columns">
        <section>
          {current ? (
            <>
              <h2>
                {current.booking?.parentName} ({current.booking?.childName}), until {clock(current.end)}
              </h2>
              {leftSlot === current.id ? (
                <button onClick={() => (setLeftSlot(''), setLeft(''))}>Join again</button>
              ) : (
                // A new key for each slot: leave the last room, join the next.
                <Meeting key={current.id} tokenPath={`/api/teacher/slots/${current.id}/token`} end={current.end} otherLabel="parent" onEnded={(t) => (setLeft(t), setLeftSlot(current.id), void refresh())} />
              )}
            </>
          ) : (
            <p className="notice" id="no-meeting">
              No meeting now.{evening.next ? ' The next family comes in at the start of their slot, or press Next to let them in now.' : ''}
            </p>
          )}
          {left && <p role="status">{left}</p>}
          <p className="controls">
            <button id="next" onClick={next} disabled={!current && !evening.next}>
              Next
            </button>
          </p>
          {error && <p role="alert">{error}</p>}
        </section>
        <aside>
          <AddSlots onDone={refresh} />
          <ol className="slots">
            {evening.slots.map((s) => (
              <li key={s.id} data-slot={s.id} data-phase={s.phase} className={s.id === evening.current ? 'current' : undefined}>
                {clock(s.start)} {s.booking ? `${s.booking.parentName} (${s.booking.childName})` : <span className="muted">free</span>}
                {s.phase === 'over' && <span className="muted"> done</span>}
              </li>
            ))}
          </ol>
        </aside>
      </div>
    </main>
  );
}

function AddSlots({ onDone }: { onDone: () => Promise<void> }) {
  const [start, setStart] = useState('');
  const [count, setCount] = useState('6');
  const [error, setError] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      // The browser's time zone turns the local time into an instant.
      await fetchJson('/api/teacher/slots', { body: { start: new Date(start).toISOString(), count: Number(count) } });
      setError('');
      await onDone();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <form onSubmit={submit}>
      <label>
        First slot starts
        <input id="start" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} required />
      </label>
      <label>
        Number of 10-minute slots
        <input id="count" type="number" min={1} max={36} value={count} onChange={(e) => setCount(e.target.value)} />
      </label>
      <button id="add">Add slots</button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

function SignIn({ onDone }: { onDone: () => Promise<void> }) {
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      await fetchJson('/api/teacher/sign-in', { body: { passcode } });
      await onDone();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <main>
      <h1>Teacher sign-in</h1>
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
