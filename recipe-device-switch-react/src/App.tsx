import { useMemo, useState, type FormEvent } from 'react';
import { RoomAudio, RoomProvider } from '@purpleume/react';

import { Call } from './Call';
import { describe } from './describe';
import { join, tokenSource, type Session } from './session';

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState('Not connected');
  const [busy, setBusy] = useState(false);
  // The speaker every remote voice plays on; undefined is the system default.
  // Call sets the saved one once the devices are listed.
  const [speaker, setSpeaker] = useState<string | undefined>();
  const getToken = useMemo(() => (session ? tokenSource(session) : null), [session]);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    try {
      setSession(await join(String(form.get('room')), String(form.get('name'))));
    } catch (err) {
      setStatus((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (session && getToken) {
    return (
      <main>
        {/* Mounting the provider joins the room; unmounting it leaves. */}
        <RoomProvider
          getToken={getToken}
          onError={(err) => {
            setSession(null);
            setStatus(describe(err));
          }}
          onDisconnected={(reason) => {
            setSession(null);
            setStatus(`Left the room: ${reason}`);
          }}
        >
          <Call session={session} speaker={speaker} onSpeaker={setSpeaker} />
          <RoomAudio outputDeviceId={speaker} />
        </RoomProvider>
      </main>
    );
  }

  return (
    <main>
      <h1>Switch devices</h1>
      <form onSubmit={onSubmit}>
        <label>
          Room <input name="room" required defaultValue="devices-demo" />
        </label>
        <label>
          Your name <input name="name" required maxLength={40} />
        </label>
        <button disabled={busy}>Join</button>
      </form>
      <p role="status">{status}</p>
    </main>
  );
}
