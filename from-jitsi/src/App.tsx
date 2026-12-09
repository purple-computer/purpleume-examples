import { useMemo, useState, type FormEvent } from 'react';
import { RoomAudio, RoomProvider } from '@purpleume/react';

import { Call } from './Call';
import { describe } from './describe';
import { join, tokenSource, type Session } from './session';

// The options of Room.connect, read when joining.
const OPTIONS = {
  // Opens the message connection together with the room: the chat.
  messages: true,
  // Small or hidden video is received at a lower simulcast layer, the job
  // Jitsi's last-N and the videobridge did for you.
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
      setSession(await join(String(form.get('room')), String(form.get('name')), String(form.get('passcode') ?? '')));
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
          Was: new JitsiMeetExternalAPI('meet.example.com', { roomName, jwt, parentNode })
          and its iframe. The call is now your own React tree: mounting the
          provider joins, unmounting it leaves (was: api.dispose()).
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
            // `kicked` when a moderator removed you (was: the kicked event).
            setStatus(reason === 'kicked' ? 'A moderator removed you from the room.' : `Left the room: ${reason}`);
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
      <h1>Meeting (moved from Jitsi)</h1>
      <form onSubmit={onSubmit}>
        <label>
          Room <input id="room" name="room" required defaultValue="team-sync" />
        </label>
        <label>
          Your name <input id="name" name="name" required maxLength={40} />
        </label>
        <label>
          Moderator passcode <input id="passcode" name="passcode" type="password" placeholder="leave empty to join" />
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
