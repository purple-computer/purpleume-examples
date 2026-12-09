import { useMemo, useState, type FormEvent } from 'react';
import { RoomAudio, RoomProvider } from '@purpleume/react';

import { Call } from './Call';
import { describe } from './describe';
import { join, tokenSource, type Session } from './session';

// The options of Room.connect, read when joining.
const OPTIONS = {
  // Opens the message connection together with the room: what the chat
  // client did before.
  messages: true,
  // Small or hidden video is received at a lower simulcast layer: what the
  // video quality argument of renderVideo or attachVideo chose by hand.
  adaptiveStream: true,
};

/** Why the page is back at the form, for the status line. */
export function leftText(reason: string): string {
  switch (reason) {
    case 'kicked':
      return 'The host removed you from the session.'; // was: the host called removeUser
    case 'room_closed':
      return 'The host ended the session.'; // was: the host left with leave(true)
    case 'client_initiated':
      return 'You left the session.';
    default:
      return `Left the session: ${reason}`;
  }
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
      setSession(await join(String(form.get('topic')), String(form.get('name')), String(form.get('passcode') ?? '')));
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
          Was: ZoomVideo.createClient(), client.init('en-US', 'Global'), then
          client.join(topic, signature, userName) and client.getMediaStream().
          Mounting the provider joins; unmounting it leaves (was: client.leave()).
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
            setStatus(leftText(reason));
          }}
        >
          <Call session={session} />
          {/* Was: stream.startAudio(), which also played the others */}
          <RoomAudio />
        </RoomProvider>
      </main>
    );
  }

  return (
    <main>
      <h1>Video session (moved from the Zoom Video SDK)</h1>
      <form onSubmit={onSubmit}>
        <label>
          Session topic <input id="topic" name="topic" required maxLength={200} defaultValue="Weekly review" />
        </label>
        <label>
          Your name <input id="name" name="name" required maxLength={40} />
        </label>
        <label>
          Host passcode <input id="passcode" name="passcode" type="password" placeholder="leave empty to join" />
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
