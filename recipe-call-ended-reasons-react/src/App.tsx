import { useMemo, useRef, useState, type FormEvent } from 'react';
import { RoomAudio, RoomProvider } from '@purpleume/react';
import { PurpleumeError } from '@purpleume/rtc';

import { Call } from './Call';
import { describe } from './describe';
import { EndScreenView } from './EndScreenView';
import { endedPath } from './reasons';
import { join, tokenSource, type Session } from './session';
import { useLocation } from './useLocation';

export function App() {
  const [url, navigate] = useLocation();
  const [session, setSession] = useState<Session | null>(null);
  // Changes on Rejoin: a new key remounts RoomProvider, which joins again.
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState('Not connected');
  const [busy, setBusy] = useState(false);
  // Your server's sentence, kept from the moment it arrives until the end screen.
  const note = useRef<string | null>(null);
  const getToken = useMemo(() => (session ? tokenSource(session, attempt === 0) : null), [session, attempt]);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    try {
      setSession(await join(String(form.get('room')), String(form.get('name')), String(form.get('passcode') ?? '')));
      setAttempt(0);
      note.current = null;
      navigate('/call');
    } catch (err) {
      setStatus((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (url.pathname === '/ended') {
    return (
      <main>
        <EndScreenView
          reason={url.searchParams.get('reason') ?? 'unknown'}
          why={url.searchParams.get('why') ?? undefined}
          note={note.current}
          canRejoin={session !== null}
          onRejoin={() => {
            note.current = null;
            setAttempt((a) => a + 1);
            navigate('/call', true);
          }}
          onHome={() => {
            setSession(null);
            navigate('/');
          }}
        />
      </main>
    );
  }

  if (url.pathname === '/call' && session && getToken) {
    return (
      <main>
        {/* Mounting the provider joins the room; unmounting it leaves. Keep it
            above anything that may unmount during the call. */}
        <RoomProvider
          key={`${session.room}:${attempt}`}
          getToken={getToken}
          // The sentence from your server arrives as a message.
          options={{ messages: true }}
          onError={(err) => {
            // Joining failed: back to the form with the reason.
            setStatus(describe(err));
            navigate('/', true);
          }}
          onDisconnected={(reason, error) => {
            // The room ended. The reason goes into the URL; the end screen is
            // the only thing that unmounts the provider.
            const why = error instanceof PurpleumeError ? error.reason : undefined;
            navigate(endedPath(reason, why), true);
          }}
        >
          <Call session={session} onNote={(text) => (note.current = text)} />
          <RoomAudio />
        </RoomProvider>
      </main>
    );
  }

  return (
    <main>
      <h1>Why the call ended</h1>
      <form onSubmit={onSubmit}>
        <label>
          Room <input name="room" required defaultValue="ended-demo" />
        </label>
        <label>
          Your name <input name="name" required maxLength={40} />
        </label>
        <label>
          Host passcode (optional) <input name="passcode" type="password" autoComplete="off" />
        </label>
        <button disabled={busy}>Join</button>
      </form>
      <p role="status">{status}</p>
    </main>
  );
}
