import { useMemo, useState, type FormEvent } from 'react';
import { RoomAudio, RoomProvider } from '@purpleume/react';

import { Call } from './Call';
import { describe } from './describe';
import { join, tokenSource, type Session } from './session';

// The options of Room.connect, read when joining.
const OPTIONS = {
  // Opens the message connection together with the room: what went over
  // publishData and useDataChannel before.
  messages: true,
  // Same name as LiveKit's room option: video that is small or scrolled away
  // is received at a lower simulcast layer.
  adaptiveStream: true,
};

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
        {/*
          Was: <LiveKitRoom serverUrl={serverUrl} token={token} connect video audio>.
          The serverUrl prop goes away, and getToken replaces the token prop: it is
          called to join and again when a reconnect needs a fresh token.
          Mounting the provider joins; unmounting it leaves.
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
            setStatus(`Left the room: ${reason}`);
          }}
        >
          <Call session={session} />
          {/* Was: <RoomAudioRenderer /> */}
          <RoomAudio />
        </RoomProvider>
      </main>
    );
  }

  return (
    <main>
      <h1>Meeting (moved from LiveKit)</h1>
      <form onSubmit={onSubmit}>
        <label>
          Room <input id="room" name="room" required defaultValue="daily-standup" />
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
