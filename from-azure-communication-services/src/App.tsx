import { useCallback, useState, type FormEvent } from 'react';

import { Call } from './Call';
import { join, type Session } from './session';

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState('Not connected');
  const [busy, setBusy] = useState(false);
  const onLeft = useCallback((why: string) => {
    setSession(null);
    setStatus(why);
  }, []);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    try {
      // Was: fetch a "voip" token, createCallAgent(credential), callAgent.join({ roomId }).
      setSession(await join(String(form.get('room')), String(form.get('name'))));
    } catch (err) {
      setStatus((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (session) {
    return (
      <main>
        <Call session={session} onLeft={onLeft} />
      </main>
    );
  }

  return (
    <main>
      <h1>Video call (moved from Azure Communication Services)</h1>
      <form onSubmit={onSubmit}>
        <label>
          Room <input id="room" name="room" required defaultValue="support-call" />
        </label>
        <label>
          Your name <input id="name" name="name" required maxLength={40} />
        </label>
        <button id="join" disabled={busy}>
          Join
        </button>
      </form>
      <p id="status" role="status">
        {status}
      </p>
    </main>
  );
}
