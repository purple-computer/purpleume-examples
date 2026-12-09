'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { RoomAudio, RoomProvider, useCamera, useMicrophone, useParticipants, useRoom, VideoTrack } from '@purpleume/react';

import { post } from '../post';

const PAIRS = ['en-ja', 'en-es', 'en-zh', 'en-pt'];
type Inbox = { me: { name: string; pairs: string[]; available: boolean; busy: string }; offer: null | { callId: string; pair: string; expiresAt: number } };

export function SignIn() {
  const router = useRouter();
  const [error, setError] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    try {
      await post('/api/interpreter', { passcode: data.get('passcode'), name: data.get('name'), pairs: data.getAll('pairs') });
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <form onSubmit={(e) => void submit(e)}>
      <label>
        Your name
        <input name="name" maxLength={30} required />
      </label>
      <label>
        Interpreter passcode
        <input name="passcode" type="password" required />
      </label>
      <fieldset>
        <legend>Language pairs</legend>
        {PAIRS.map((p) => (
          <label key={p}>
            <input type="checkbox" name="pairs" value={p} /> {p}
          </label>
        ))}
      </fieldset>
      <button>Sign in</button>
      {error && <span role="alert">{error}</span>}
    </form>
  );
}

export function Console() {
  const [inbox, setInbox] = useState<Inbox | null>(null);
  const [error, setError] = useState('');
  const refresh = useCallback(async () => {
    const res = await fetch('/api/interpreter/inbox', { cache: 'no-store' });
    if (res.ok) setInbox((await res.json()) as Inbox);
  }, []);
  // The console must be open for requests to arrive: it asks every two seconds.
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 2000);
    return () => clearInterval(timer);
  }, [refresh]);
  const act = (path: string, body: unknown) => async () => {
    try {
      await post(path, body);
      setError('');
    } catch (err) {
      setError((err as Error).message);
    }
    await refresh();
  };
  if (!inbox) return <p role="status">Loading...</p>;
  const { me, offer } = inbox;

  if (me.busy) {
    return (
      <RoomProvider
        getToken={async () => (await post('/api/interpreter/token')).token as string}
        onDisconnected={() => void post('/api/interpreter/leave').then(refresh)}
        onError={(err) => setError(err.message)}
      >
        <Interpreting />
        <RoomAudio />
        {error && <p role="alert">{error}</p>}
      </RoomProvider>
    );
  }
  return (
    <>
      <p className="controls">
        <span>
          {me.name}, {me.pairs.join(', ')}: <strong id="availability">{me.available ? 'available' : 'away'}</strong>
        </span>
        <button onClick={act('/api/interpreter/availability', { available: !me.available })}>{me.available ? 'Go away' : 'Be available'}</button>
      </p>
      {offer ? (
        <div className="offer" role="alert" id="offer">
          <p>
            A call needs an interpreter for <strong>{offer.pair}</strong>. Answer within {Math.max(0, Math.round((offer.expiresAt - Date.now()) / 1000))} seconds.
          </p>
          <button onClick={act('/api/interpreter/answer', { callId: offer.callId, accept: true })}>Accept and join</button> <button onClick={act('/api/interpreter/answer', { callId: offer.callId, accept: false })}>Decline</button>
        </div>
      ) : (
        <p className="muted">{me.available ? 'Waiting for a request. Keep this tab open.' : 'You are away: no requests arrive.'}</p>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  );
}

function Interpreting() {
  const { state, disconnect } = useRoom();
  const camera = useCamera();
  const microphone = useMicrophone();
  const participants = useParticipants();
  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch(() => {});
    microphone.start().catch(() => {});
  }, [state, camera, microphone]);
  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Joining the call...</p>;
  return (
    <>
      <p className="controls">
        <strong>Interpreting</strong>
        <button onClick={() => void disconnect()}>Leave the call</button>
      </p>
      <div className="tiles">
        {participants.map((p) => (
          <figure key={p.identity} data-identity={p.identity}>
            {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} /> : <div className="off">Camera off</div>}
            <figcaption>{p.isLocal ? `${p.name ?? p.identity} (you)` : (p.name ?? p.identity)}</figcaption>
          </figure>
        ))}
      </div>
    </>
  );
}
