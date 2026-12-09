import { useCallback, useMemo, useState, type FormEvent } from 'react';
import { RoomAudio, RoomProvider } from '@purpleume/react';

import { Call } from './Call';
import { describe } from './describe';
import { Precheck, type Devices } from './Precheck';
import { warnings, type CheckState } from './checks';
import { join, tokenSource, type Session } from './session';

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState('Not connected');
  const [busy, setBusy] = useState(false);
  const [check, setCheck] = useState<CheckState>({ camera: 'pending', microphone: 'pending', heard: false, network: 'pending' });
  const [devices, setDevices] = useState<Devices>({ cameraId: undefined, microphoneId: undefined });
  const onDevices = useCallback((d: Devices) => setDevices(d), []);
  const getToken = useMemo(() => (session ? tokenSource(session) : null), [session]);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    try {
      // Joining unmounts the check, which stops its preview: the call captures again.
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
          <Call session={session} devices={devices} />
          <RoomAudio />
        </RoomProvider>
      </main>
    );
  }

  const ready = check.camera !== 'pending' && check.microphone !== 'pending' && check.network !== 'pending';
  const issues = warnings(check).length > 0;
  return (
    <main>
      <h1>Before you join</h1>
      <Precheck onState={setCheck} onDevices={onDevices} />
      <form onSubmit={onSubmit}>
        <label>
          Room <input name="room" required defaultValue="precheck-demo" />
        </label>
        <label>
          Your name <input name="name" required maxLength={40} />
        </label>
        {/* The check advises; it never keeps anyone out. */}
        <button disabled={busy}>{!ready ? 'Join without waiting' : issues ? 'Join anyway' : 'Join'}</button>
      </form>
      <p role="status">{status}</p>
    </main>
  );
}
