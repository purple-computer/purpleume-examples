import { useMemo, useState } from 'react';
import { RoomAudio, RoomProvider } from '@purpleume/react';

import { Call } from './Call';
import { describe } from './describe';
import { PreJoin } from './PreJoin';
import { join, tokenSource, type Choice, type Session } from './session';

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const getToken = useMemo(() => (session ? tokenSource(session) : null), [session]);

  async function onJoin(room: string, name: string, choice: Choice) {
    setBusy(true);
    try {
      setSession(await join(room, name, choice));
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
          <Call session={session} />
          <RoomAudio />
        </RoomProvider>
      </main>
    );
  }

  return (
    <main>
      <h1>Camera and microphone check</h1>
      <PreJoin onJoin={onJoin} busy={busy} />
      <p role="status">{status}</p>
    </main>
  );
}
