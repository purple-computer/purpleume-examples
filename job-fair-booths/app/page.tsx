'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { RoomProvider } from '@purpleume/react';

import { Call, describe, tokenFrom } from './call';

type Booth = { id: string; company: string; roles: string[]; minutes: number; waiting: number; place: number };
type Hall = { me: { name: string; field: string } | null; booths: Booth[]; talk: { company: string; recruiter: string; endsAt: number } | null };

// The candidate's page: the hall of booths, the lines, and the talk when a
// recruiter calls.
export default function HallPage() {
  const [hall, setHall] = useState<Hall | null>(null);
  const [joined, setJoined] = useState(false);
  const [note, setNote] = useState('');

  const refresh = useCallback(async () => {
    const res = await fetch('/api/hall');
    if (res.ok) setHall(await res.json());
    else setNote((await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`);
  }, []);
  useEffect(() => {
    if (joined) return;
    void refresh();
    const t = setInterval(() => void refresh(), 3000);
    return () => clearInterval(t);
  }, [joined, refresh]);

  // A short sound when a recruiter calls.
  const rang = useRef(false);
  useEffect(() => {
    if (!hall?.talk) rang.current = false;
    else if (!rang.current) {
      rang.current = true;
      beep();
    }
  }, [hall?.talk]);

  async function setLine(booth: string, join: boolean) {
    setNote('');
    const res = await fetch('/api/lines', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ booth, join }) });
    if (!res.ok) setNote((await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`);
    await refresh();
  }

  if (!hall) return <main>Loading...</main>;
  if (!hall.me) return <SignUp onDone={refresh} />;
  return (
    <main className="wide">
      <h1>Career fair</h1>
      <p className="muted">
        Signed in as {hall.me.name}, {hall.me.field}. Stand in up to three lines; a recruiter calls you when it is your turn.
      </p>
      {note && <p role="status">{note}</p>}
      {hall.talk && !joined && (
        <section aria-label="You are next" className="turn">
          <p id="called">
            {hall.talk.recruiter} from <b>{hall.talk.company}</b> is ready for you. Check your camera and join.
          </p>
          <button id="join" onClick={() => setJoined(true)}>
            Join the talk
          </button>
        </section>
      )}
      {hall.talk && joined && (
        <RoomProvider
          getToken={tokenFrom('/api/talk/token')}
          onError={(err) => {
            setJoined(false);
            setNote(describe(err));
          }}
          onDisconnected={(reason) => {
            setJoined(false);
            setNote(reason === 'room_closed' ? `Your talk with ${hall.talk?.company} has ended. Good luck!` : `The talk ended: ${reason}.`);
            void refresh();
          }}
        >
          <h2>Talk with {hall.talk.company}</h2>
          <Call otherLabel="The recruiter" endsAt={hall.talk.endsAt} />
        </RoomProvider>
      )}
      {!joined && (
        <ul id="booths" className="booths">
          {hall.booths.map((b) => (
            <li key={b.id} data-booth={b.id}>
              <h2>{b.company}</h2>
              <p className="muted">
                {b.roles.join(', ')}. Talks of {b.minutes} minutes.
              </p>
              <p>
                {b.waiting} in line
                {b.place > 0 && (
                  <>
                    , you are <b className="place">number {b.place}</b>
                  </>
                )}
              </p>
              {b.place > 0 ? (
                <button onClick={() => void setLine(b.id, false)}>Leave the line</button>
              ) : (
                <button className="join-line" onClick={() => void setLine(b.id, true)}>
                  Join the line
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}

function SignUp({ onDone }: { onDone: () => Promise<void> }) {
  const [name, setName] = useState('');
  const [field, setField] = useState('');
  const [note, setNote] = useState('');
  return (
    <main>
      <h1>Career fair</h1>
      {/* Stands in for the university sign-in. */}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const res = await fetch('/api/candidate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, field }) });
          if (!res.ok) return setNote((await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`);
          await onDone();
        }}
      >
        <label>
          Your name <input id="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required />
        </label>
        <label>
          Field of study <input id="field" value={field} onChange={(e) => setField(e.target.value)} maxLength={80} required />
        </label>
        <button id="enter">Enter the fair</button>
        {note && <p role="alert">{note}</p>}
      </form>
    </main>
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
