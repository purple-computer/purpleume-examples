import { useMemo, useState, type FormEvent } from 'react';
import { RoomAudio, RoomProvider } from '@purpleume/react';

import { Candidate } from './Candidate';
import { describe } from './describe';
import { Proctor } from './Proctor';
import { join, tokenSource, type Session } from './session';

// The options of Room.connect, read when joining.
const OPTIONS = {
  // Opens the message connection: the proctor's warnings.
  messages: true,
  // The proctor's grid shows small cameras: those are received at a low
  // simulcast layer, and the candidate opened in detail at a high one.
  adaptiveStream: true,
};

/** Why the page is back at the form, for the status line. */
export function leftText(reason: string): string {
  if (reason === 'kicked' || reason === 'banned') return 'The proctor ended your attempt.';
  if (reason === 'client_initiated') return 'You left the exam.';
  return `Left the exam: ${reason}`;
}

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState('Not connected');
  const [busy, setBusy] = useState(false);
  const getToken = useMemo(() => (session ? tokenSource(session) : null), [session]);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    try {
      setSession(await join(String(form.get('exam')), String(form.get('name')), String(form.get('passcode') ?? '')));
    } catch (err) {
      setStatus((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (session && getToken) {
    return (
      <main>
        <RoomProvider
          getToken={getToken}
          options={OPTIONS}
          onError={(err) => {
            setSession(null);
            setStatus(describe(err));
          }}
          onDisconnected={(reason) => {
            setSession(null);
            setStatus(leftText(reason));
          }}
        >
          {session.proctor ? <Proctor session={session} /> : <Candidate session={session} />}
          {/* The proctor hears the candidates' rooms. Candidates receive no audio. */}
          {session.proctor && <RoomAudio />}
        </RoomProvider>
      </main>
    );
  }

  return (
    <main>
      <h1>Online exam</h1>
      <p className="note">Use a computer with a camera and a microphone. You will share your entire screen for the whole exam.</p>
      <form onSubmit={onSubmit}>
        <label>
          Exam <input id="exam" name="exam" required defaultValue="math-101-morning" />
        </label>
        <label>
          Your name <input id="name" name="name" required maxLength={40} />
        </label>
        <label>
          Proctor passcode <input id="passcode" name="passcode" type="password" placeholder="candidates leave this empty" />
        </label>
        <button id="join" disabled={busy}>
          Enter
        </button>
      </form>
      <p id="status" role="status">
        {status}
      </p>
    </main>
  );
}
