import { useMemo, useState, type FormEvent } from 'react';
import { RoomAudio, RoomProvider } from '@purpleume/react';

import { Call } from './Call';
import { describe } from './describe';
import { join, tokenSource, type Role, type Session } from './session';

// Opens the message connection together with the room: what session.signal carried.
const OPTIONS = { messages: true };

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
      const role = String(form.get('role')) as Role;
      const passcode = String(form.get('passcode') ?? '') || undefined;
      setSession(await join(String(form.get('appointment')), String(form.get('name')), role, passcode));
    } catch (err) {
      setStatus((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (session && getToken) {
    return (
      <main>
        {/*
          Was: OT.initSession(applicationId, sessionId) and session.connect(token).
          The room is in the token; mounting the provider joins and unmounting
          it leaves (was: session.disconnect()).
        */}
        <RoomProvider
          getToken={getToken}
          options={OPTIONS}
          onError={(err) => {
            setSession(null);
            setStatus(describe(err));
          }}
          onDisconnected={(reason) => {
            setSession(null);
            setStatus(`Left the appointment: ${reason}`);
          }}
        >
          <Call session={session} />
          <RoomAudio />
        </RoomProvider>
      </main>
    );
  }

  return (
    <main>
      <h1>Appointment call (moved from the Vonage Video API)</h1>
      <form onSubmit={onSubmit}>
        <label>
          Appointment <input id="appointment" name="appointment" required maxLength={40} pattern="[A-Za-z0-9\-]{1,40}" defaultValue="812" />
        </label>
        <label>
          Your name <input id="name" name="name" required maxLength={40} />
        </label>
        <label>
          Role
          <select id="role" name="role" defaultValue="publisher">
            <option value="publisher">Publisher</option>
            <option value="subscriber">Subscriber (watch only)</option>
            <option value="moderator">Moderator</option>
          </select>
        </label>
        <label>
          Moderator passcode <input id="passcode" name="passcode" type="password" autoComplete="off" />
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
