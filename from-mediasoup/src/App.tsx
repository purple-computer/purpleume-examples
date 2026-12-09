import { useMemo, useState, type FormEvent } from 'react';
import { RoomAudio, RoomProvider } from '@purpleume/react';

import { Call } from './Call';
import { describe } from './describe';
import { join, tokenSource, type Session } from './session';

// The options of Room.connect, read when joining.
const OPTIONS = {
  // Opens the message connection together with the room: what the data
  // producers and consumers carried before.
  messages: true,
  // Small or hidden video is received at a lower simulcast layer: what your
  // consumer.setPreferredLayers() calls chose by hand.
  adaptiveStream: true,
};

/** Why the page is back at the form, for the status line. */
export function leftText(reason: string): string {
  if (reason === 'kicked') return 'The host closed your connection.'; // was: your server closed the peer
  if (reason === 'client_initiated') return 'You left the room.';
  return `Left the room: ${reason}`;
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
      setSession(await join(String(form.get('room')), String(form.get('name')), form.get('viewer') === 'on', String(form.get('passcode') ?? '')));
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
          Was: new protoo.Peer(new WebSocketTransport(url)), then
            device = new Device(); await device.load({ routerRtpCapabilities });
            sendTransport = device.createSendTransport(params) with its
            'connect' and 'produce' handlers, and recvTransport the same.
          getToken replaces all of it: it is called to join and again when a
          reconnect needs a fresh token. Mounting the provider joins;
          unmounting it leaves and closes everything (was: closing the
          transports and the WebSocket in the right order).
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
          {/* Was: an <audio> element for each audio consumer's track */}
          <RoomAudio />
        </RoomProvider>
      </main>
    );
  }

  return (
    <main>
      <h1>Meeting (moved from mediasoup)</h1>
      <form onSubmit={onSubmit}>
        <label>
          Room <input id="room" name="room" required defaultValue="team-sync" />
        </label>
        <label>
          Your name <input id="name" name="name" required maxLength={40} />
        </label>
        <label>
          Host passcode <input id="passcode" name="passcode" type="password" placeholder="leave empty to join" />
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
