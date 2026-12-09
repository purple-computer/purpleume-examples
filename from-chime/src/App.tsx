import { useMemo, useState, type FormEvent } from 'react';
import { RoomAudio, RoomProvider } from '@purpleume/react';

import { Call } from './Call';
import { describe } from './describe';
import { join, tokenSource, type Session } from './session';

// The options of Room.connect, read when joining.
const OPTIONS = {
  // Opens the message connection together with the room: what went over
  // realtimeSendDataMessage before.
  messages: true,
  // Small or hidden video is received at a lower simulcast layer, so you do
  // not have to manage a fixed number of video tiles to save bandwidth.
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
      setSession(await join(String(form.get('meeting')), String(form.get('name')), form.get('viewer') === 'on'));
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
          Was: <MeetingProvider> around the app, then
            await meetingManager.join(new MeetingSessionConfiguration(Meeting, Attendee));
            await meetingManager.start();
          getToken replaces the two objects: it is called to join and again
          when a reconnect needs a fresh token. Mounting the provider joins;
          unmounting it leaves (was: meetingManager.leave()).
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
            setStatus(`Left the meeting: ${reason}`);
          }}
        >
          <Call session={session} />
          {/* Was: audioVideo.bindAudioElement(element), done by MeetingProvider */}
          <RoomAudio />
        </RoomProvider>
      </main>
    );
  }

  return (
    <main>
      <h1>Meeting (moved from the Amazon Chime SDK)</h1>
      <form onSubmit={onSubmit}>
        <label>
          Meeting <input id="meeting" name="meeting" required defaultValue="weekly-review" />
        </label>
        <label>
          Your name <input id="name" name="name" required maxLength={40} />
        </label>
        <label className="check">
          <input id="viewer" name="viewer" type="checkbox" /> Watch only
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
