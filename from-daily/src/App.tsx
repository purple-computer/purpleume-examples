import { useMemo, useState, type FormEvent } from 'react';
import { RoomAudio, RoomProvider } from '@purpleume/react';

import { Call } from './Call';
import { describe } from './describe';
import { join, tokenSource, type Session } from './session';

// Opens the message connection together with the room: the app messages.
const OPTIONS = { messages: true };

// Was: https://your-team.daily.co/<room>. The link now opens this page with
// the room filled in.
const roomFromLink = () => new URLSearchParams(location.search).get('room') ?? 'team-sync';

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
      const passcode = String(form.get('passcode') ?? '') || undefined;
      setSession(await join(String(form.get('room')), String(form.get('name')), { cameraOff: form.get('cameraOff') === 'on', passcode }));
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
          Was: <DailyProvider callObject={callObject}> and callObject.join({ url, token }).
          The room comes from the token; mounting the provider joins and
          unmounting it leaves.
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
            // `kicked` is what an ejected participant sees.
            setStatus(reason === 'kicked' ? 'The owner removed you from the room' : `Left the room: ${reason}`);
          }}
        >
          <Call session={session} />
          {/* Was: <DailyAudio /> */}
          <RoomAudio />
        </RoomProvider>
      </main>
    );
  }

  return (
    <main>
      <h1>Team call (moved from Daily)</h1>
      <form onSubmit={onSubmit}>
        <label>
          Room <input id="room" name="room" required maxLength={64} defaultValue={roomFromLink()} />
        </label>
        <label>
          Your name <input id="name" name="name" required maxLength={40} />
        </label>
        <label>
          Owner passcode <input id="passcode" name="passcode" type="password" autoComplete="off" placeholder="only for the owner" />
        </label>
        <label className="inline">
          <input id="cameraOff" name="cameraOff" type="checkbox" /> Join with the camera off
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
