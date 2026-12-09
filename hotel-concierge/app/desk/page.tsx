'use client';

import { useCallback, useEffect, useState } from 'react';
import { PurpleumeError } from '@purpleume/rtc';
import { RoomProvider, useMessages } from '@purpleume/react';

import { Call, describe, tokenFrom } from '../call';

type Req = { id: string; hotelRoom: string; video: boolean; createdAt: number; status: string; answeredAt?: number; endedAt?: number };
type Board = { rooms: { hotelRoom: string; occupied: boolean; link: string | null }[]; waiting: Req[]; current: Req | null; finished: Req[]; now: number };

// The concierge's desk: waiting guests, the call, notes, and the cards.
export default function Desk() {
  const [board, setBoard] = useState<Board | null>(null);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [note, setNote] = useState('');

  const refresh = useCallback(async () => {
    const res = await fetch('/api/desk');
    if (res.status === 403) return setSignedIn(false);
    if (res.ok) {
      setSignedIn(true);
      setBoard(await res.json());
    } else setNote((await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`);
  }, []);
  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 3000);
    return () => clearInterval(t);
  }, [refresh]);

  async function post(path: string, body?: unknown) {
    setNote('');
    const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!res.ok) setNote((await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`);
    await refresh();
  }

  if (signedIn === false) return <SignIn onDone={refresh} />;
  if (!board) return <main>Loading...</main>;
  const minutes = (since: number) => Math.max(0, Math.floor((board.now - since) / 60_000));
  return (
    <main className="wide">
      <h1>Concierge desk</h1>
      {note && <p role="alert">{note}</p>}
      <div className="columns">
        <section aria-label="Current call">
          {board.current ? (
            <>
              <h2 id="current">
                Room {board.current.hotelRoom} <span className="muted">({board.current.video ? 'video' : 'voice'})</span>
              </h2>
              <RoomProvider key={board.current.id} getToken={tokenFrom('/api/desk/token')} options={{ messages: true }} onError={(err) => setNote(describe(err))}>
                <Call video otherLabel="The guest" />
                <NotesSender />
              </RoomProvider>
              <p className="controls">
                <button id="end" onClick={() => void post('/api/desk/end')}>
                  End call
                </button>
              </p>
            </>
          ) : (
            <p className="muted">No call. Answer a waiting guest.</p>
          )}
          <h2>Waiting ({board.waiting.length})</h2>
          <ol id="waiting">
            {board.waiting.map((r) => (
              <li key={r.id}>
                Room <b>{r.hotelRoom}</b>, {r.video ? 'video' : 'voice'}, waiting {minutes(r.createdAt)} min{' '}
                <button className="answer" disabled={Boolean(board.current)} onClick={() => void post('/api/desk/answer', { id: r.id })}>
                  Answer
                </button>
              </li>
            ))}
          </ol>
        </section>
        <aside>
          <h2>Rooms</h2>
          {/* Your property system would check guests in and out. */}
          <ul id="rooms" className="rooms">
            {board.rooms.map((r) => (
              <li key={r.hotelRoom} data-room={r.hotelRoom}>
                <b>{r.hotelRoom}</b>{' '}
                {r.occupied ? (
                  <>
                    <a href={`/api/desk/qr?room=${r.hotelRoom}`} target="_blank" rel="noreferrer">
                      QR card
                    </a>{' '}
                    <a className="guest-link" href={r.link ?? '#'} target="_blank" rel="noreferrer">
                      Guest page
                    </a>{' '}
                    <button onClick={() => void post('/api/desk/stays', { hotelRoom: r.hotelRoom, action: 'check-out' })}>Check out</button>
                  </>
                ) : (
                  <button className="check-in" onClick={() => void post('/api/desk/stays', { hotelRoom: r.hotelRoom, action: 'check-in' })}>
                    Check in
                  </button>
                )}
              </li>
            ))}
          </ul>
          <h2>Finished</h2>
          <ul id="finished" className="muted">
            {board.finished.map((r) => (
              <li key={r.id}>
                Room {r.hotelRoom}, {r.answeredAt && r.endedAt ? `${Math.round((r.endedAt - r.answeredAt) / 60_000)} min` : 'not answered'}
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </main>
  );
}

/**
 * Notes for the guest: a restaurant, a time, a confirmation number. They go
 * to the room on the topic "notes", and the guest's page keeps them after the
 * call. Messages are not stored by purpleUMe; keep your own copy if you need one.
 */
function NotesSender() {
  const { send, state, messages } = useMessages('notes');
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  return (
    <form
      aria-label="Notes"
      className="notes"
      onSubmit={async (e) => {
        e.preventDefault();
        const payload = text.trim();
        if (!payload) return;
        try {
          await sendWithRetry(() => send(payload));
          setText('');
          setNote('');
        } catch (err) {
          setNote(describe(err as Error));
        }
      }}
    >
      <label>
        Note for the guest <input id="note" value={text} onChange={(e) => setText(e.target.value)} maxLength={500} placeholder="Table for two at Sora, 19:30, ref. 4821" />
      </label>
      <button id="send-note" disabled={state !== 'open'}>
        Send
      </button>
      {note && <p role="alert">{note}</p>}
      <ul id="sent-notes" className="muted">
        {messages.filter((m) => m.isLocal).map((m) => (
          <li key={m.id}>{m.payload}</li>
        ))}
      </ul>
    </form>
  );
}

/** Messages can still be connecting just after they open: try a few times. */
async function sendWithRetry<T>(fn: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (!(err instanceof PurpleumeError && err.code === 'not_connected') || i >= 4) throw err;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}

function SignIn({ onDone }: { onDone: () => Promise<void> }) {
  const [passcode, setPasscode] = useState('');
  const [note, setNote] = useState('');
  return (
    <main>
      <h1>Concierge desk</h1>
      {/* Stands in for your staff sign-in. */}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const res = await fetch('/api/desk/sign-in', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passcode }) });
          if (!res.ok) return setNote((await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`);
          await onDone();
        }}
      >
        <label>
          Concierge passcode <input id="passcode" type="password" value={passcode} onChange={(e) => setPasscode(e.target.value)} required />
        </label>
        <button id="sign-in">Sign in</button>
        {note && <p role="alert">{note}</p>}
      </form>
    </main>
  );
}
