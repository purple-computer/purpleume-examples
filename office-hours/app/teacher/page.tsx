'use client';

import { useCallback, useEffect, useState } from 'react';
import { RoomProvider } from '@purpleume/react';

import { Call, describe, tokenFrom } from '../call';

type Board = {
  waiting: { name: string; question: string; joinedAt: number }[];
  current: { name: string; question: string; room: string; calledAt: number } | null;
  helped: { name: string; question: string; at: number; seconds: number }[];
  slotMinutes: number;
  now: number;
};

// The teacher's page: the line, Next, End, and the call with the current student.
export default function Teacher() {
  const [board, setBoard] = useState<Board | null>(null);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [note, setNote] = useState('');
  const [now, setNow] = useState(() => Date.now());

  const refresh = useCallback(async () => {
    const res = await fetch('/api/teacher');
    if (res.status === 403) return setSignedIn(false);
    if (res.ok) {
      setSignedIn(true);
      setBoard(await res.json());
    }
  }, []);
  useEffect(() => {
    void refresh();
    const t = setInterval(() => {
      void refresh();
      setNow(Date.now());
    }, 3000);
    return () => clearInterval(t);
  }, [refresh]);

  async function act(path: string) {
    setNote('');
    const res = await fetch(path, { method: 'POST' });
    if (!res.ok) setNote((await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`);
    await refresh();
  }

  if (signedIn === false) return <SignIn onDone={refresh} />;
  if (!board) return <main>Loading...</main>;
  const elapsed = board.current ? Math.max(0, now - board.current.calledAt) : 0;
  const over = elapsed > board.slotMinutes * 60_000;
  return (
    <main className="wide">
      <h1>Office hours: teacher</h1>
      <div className="columns">
        <section aria-label="Current student">
          {board.current ? (
            <>
              <h2 id="current">{board.current.name}</h2>
              <p>{board.current.question}</p>
              <p className={over ? 'over' : 'muted'}>
                {Math.floor(elapsed / 60_000)} of {board.slotMinutes} minutes{over && ' - time is up'}
              </p>
              <RoomProvider key={board.current.room} getToken={tokenFrom('/api/teacher/token')} onError={(err) => setNote(describe(err))}>
                <Call otherLabel="The student" />
              </RoomProvider>
            </>
          ) : (
            <p className="muted">Nobody is with you. Press Next to call the first student.</p>
          )}
          <p className="controls">
            <button id="next" onClick={() => void act('/api/teacher/next')} disabled={board.waiting.length === 0 && !board.current}>
              Next
            </button>
            <button id="end" onClick={() => void act('/api/teacher/end')} disabled={!board.current}>
              End
            </button>
          </p>
          {note && <p role="alert">{note}</p>}
        </section>
        <aside>
          <h2>In line ({board.waiting.length})</h2>
          <ol id="line">
            {board.waiting.map((w, i) => (
              <li key={i}>
                <b>{w.name}</b>: {w.question}
              </li>
            ))}
          </ol>
          <h2>Helped today</h2>
          <ul id="helped" className="muted">
            {board.helped.map((h, i) => (
              <li key={i}>
                {new Date(h.at).toLocaleTimeString()} {h.name}, {Math.round(h.seconds / 60)} min
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </main>
  );
}

function SignIn({ onDone }: { onDone: () => Promise<void> }) {
  const [passcode, setPasscode] = useState('');
  const [note, setNote] = useState('');
  return (
    <main>
      <h1>Office hours: teacher</h1>
      {/* Stands in for your staff sign-in. */}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const res = await fetch('/api/teacher/sign-in', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passcode }) });
          if (!res.ok) return setNote((await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`);
          await onDone();
        }}
      >
        <label>
          Teacher passcode <input id="passcode" type="password" value={passcode} onChange={(e) => setPasscode(e.target.value)} required />
        </label>
        <button id="sign-in">Sign in</button>
        {note && <p role="alert">{note}</p>}
      </form>
    </main>
  );
}
