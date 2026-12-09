'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { RoomProvider } from '@purpleume/react';

import { Call, describe, tokenFrom } from './call';

type Status = { status: 'loading' | 'none' | 'done' | 'called' } | { status: 'waiting'; position: number; question: string };

// The student's page: get in line, wait, join when the teacher calls.
export default function Student() {
  const [me, setMe] = useState<Status>({ status: 'loading' });
  const [joined, setJoined] = useState(false);
  const [note, setNote] = useState('');

  const refresh = useCallback(async () => {
    const res = await fetch('/api/queue/me');
    if (res.ok) setMe(await res.json());
  }, []);

  // Ask for the place in line every few seconds while not in the call.
  useEffect(() => {
    if (joined) return;
    void refresh();
    const t = setInterval(() => void refresh(), 3000);
    return () => clearInterval(t);
  }, [joined, refresh]);

  // A short sound when it is your turn.
  const rang = useRef(false);
  useEffect(() => {
    if (me.status !== 'called' || rang.current) return;
    rang.current = true;
    beep();
  }, [me.status]);

  async function forget() {
    await fetch('/api/queue/me', { method: 'DELETE' });
    rang.current = false;
    setNote('');
    await refresh();
  }

  return (
    <main>
      <h1>Office hours</h1>
      {note && <p role="status">{note}</p>}
      {me.status === 'none' && <JoinLine onJoined={refresh} />}
      {me.status === 'waiting' && (
        <section aria-label="Waiting">
          <p id="position">
            You are number <b>{me.position}</b> in line.
          </p>
          <p className="muted">Your question: {me.question}</p>
          <button onClick={() => void forget()}>Leave the line</button>
        </section>
      )}
      {me.status === 'called' && !joined && (
        <section aria-label="Your turn">
          <p id="your-turn" className="turn">
            It is your turn. The teacher is waiting for you.
          </p>
          <button id="join" onClick={() => setJoined(true)}>
            Join the call
          </button>
        </section>
      )}
      {me.status === 'called' && joined && (
        <RoomProvider
          getToken={tokenFrom('/api/queue/me/token')}
          onError={(err) => {
            setJoined(false);
            setNote(describe(err));
          }}
          onDisconnected={(reason) => {
            setJoined(false);
            if (reason === 'room_closed') {
              setNote('The teacher ended the conversation. Thank you for coming.');
              void fetch('/api/queue/me', { method: 'DELETE' }).then(refresh);
            } else if (reason !== 'client_initiated') {
              setNote(`The call ended: ${reason}.`);
            }
          }}
        >
          <Call otherLabel="The teacher" onLeave={() => setJoined(false)} />
        </RoomProvider>
      )}
      {me.status === 'done' && (
        <section aria-label="Finished">
          <p id="done">Your conversation has ended. Thank you for coming.</p>
          <button onClick={() => void forget()}>Ask another question</button>
        </section>
      )}
    </main>
  );
}

function JoinLine({ onJoined }: { onJoined: () => Promise<void> }) {
  const [name, setName] = useState('');
  const [question, setQuestion] = useState('');
  const [note, setNote] = useState('');
  return (
    <form
      aria-label="Get in line"
      onSubmit={async (e) => {
        e.preventDefault();
        const res = await fetch('/api/queue', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, question }) });
        if (!res.ok) return setNote((await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`);
        await onJoined();
      }}
    >
      <label>
        Your name <input id="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required />
      </label>
      <label>
        Your question, in one line <input id="question" value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={200} required />
      </label>
      <button id="queue">Get in line</button>
      {note && <p role="alert">{note}</p>}
    </form>
  );
}

function beep() {
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    osc.frequency.value = 880;
    osc.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.25);
  } catch {
    // No sound before the page has been touched in some browsers; the text is enough.
  }
}
