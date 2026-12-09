'use client';

// The host: sign in, go live with camera, microphone and screen share, and
// see the raised hands.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { RoomAudio, RoomProvider, useCamera, useMessages, useMicrophone, useParticipants, useRoom, useScreenShare } from '@purpleume/react';

import { fetchJson } from '../fetch-json';
import { describe, Stage } from '../stage';

export default function Host() {
  const [stage, setStage] = useState<'sign-in' | 'ready' | 'live'>('sign-in');
  const [passcode, setPasscode] = useState('');
  const [note, setNote] = useState('');

  async function signIn(e: FormEvent) {
    e.preventDefault();
    try {
      await fetchJson('/api/host/sign-in', { body: { passcode } });
      setStage('ready');
    } catch (err) {
      setNote((err as Error).message);
    }
  }

  if (stage === 'sign-in')
    return (
      <main>
        <h1>Host sign-in</h1>
        <form onSubmit={signIn}>
          <label>
            Passcode
            <input id="passcode" type="password" value={passcode} onChange={(e) => setPasscode(e.target.value)} required />
          </label>
          <button id="sign-in">Sign in</button>
        </form>
        {note && <p role="alert">{note}</p>}
      </main>
    );
  if (stage === 'ready')
    return (
      <main>
        <h1>Host</h1>
        <button id="go-live" onClick={() => setStage('live')}>
          Go live
        </button>
        {note && <p role="status">{note}</p>}
      </main>
    );
  return (
    <main className="wide">
      <h1>Live</h1>
      <RoomProvider
        getToken={async () => (await fetchJson<{ token: string }>('/api/host/token', { method: 'POST' })).token}
        options={{ messages: true }}
        onError={(err) => (setNote(describe(err)), setStage('ready'))}
        onDisconnected={(reason) => (setNote(`The room ended: ${reason}.`), setStage('ready'))}
      >
        <HostControls />
        <Stage />
        <RoomAudio />
      </RoomProvider>
    </main>
  );
}

function HostControls() {
  const { state, disconnect } = useRoom();
  const camera = useCamera();
  const microphone = useMicrophone();
  const screen = useScreenShare();
  const participants = useParticipants();
  const hands = useMessages('hand').messages.filter((m) => !m.isLocal);
  const [note, setNote] = useState('');
  const started = useRef(false);

  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch((err: Error) => setNote(`Camera: ${describe(err)}`));
    microphone.start().catch((err: Error) => setNote(`Microphone: ${describe(err)}`));
  }, [state, camera, microphone]);

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Going live...</p>;
  return (
    <>
      <p className="controls">
        <button onClick={() => void microphone.setMuted(!microphone.muted)}>{microphone.muted ? 'Unmute' : 'Mute'}</button>
        <button onClick={() => void camera.toggle()}>{camera.enabled ? 'Camera off' : 'Camera on'}</button>
        <button onClick={() => void screen.toggle().catch((err: Error) => setNote(describe(err)))}>{screen.enabled ? 'Stop sharing' : 'Share screen'}</button>
        <button onClick={() => void disconnect()}>Leave</button>
        {note && <span role="status">{note}</span>}
      </p>
      <aside className="notice" id="hands">
        <strong>Raised hands:</strong>{' '}
        {hands.length === 0
          ? 'none yet'
          : hands.map((m) => participants.find((p) => p.identity === m.from?.identity)?.name ?? m.from?.identity).join(', ')}
      </aside>
    </>
  );
}
