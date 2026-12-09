'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { RoomAudio, RoomProvider, useCamera, useMicrophone, useRoom } from '@purpleume/react';

import { Stage } from '../stage';

type Caller = { id: string; name: string; topic: string; micCut?: boolean };
type Lineup = { waiting: Caller[]; onAir: Caller | null };

async function post(path: string, body?: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error((data.error as string) ?? `The server answered ${res.status}.`);
  return data;
}

export function SignIn() {
  const router = useRouter();
  const [error, setError] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    try {
      await post('/api/host', { passcode: new FormData(e.currentTarget).get('passcode') });
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <form onSubmit={(e) => void submit(e)}>
      <label>
        Passcode
        <input name="passcode" type="password" required />
      </label>
      <button>Sign in</button>
      {error && <span role="alert">{error}</span>}
    </form>
  );
}

export function Console() {
  const [live, setLive] = useState(false);
  const [lineup, setLineup] = useState<Lineup>({ waiting: [], onAir: null });
  const [error, setError] = useState('');
  const refresh = useCallback(async () => {
    const res = await fetch('/api/host/lineup', { cache: 'no-store' });
    if (res.ok) setLineup((await res.json()) as Lineup);
  }, []);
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

  return (
    <>
      {live ? (
        <RoomProvider getToken={async () => (await post('/api/host/token')).token as string} onError={(err) => setError(err.message)} onDisconnected={() => setLive(false)}>
          <GoLive />
          <Stage showSelf />
          <RoomAudio />
        </RoomProvider>
      ) : (
        <p className="controls">
          <button onClick={() => setLive(true)}>Go live</button>
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <h2>On air</h2>
      {lineup.onAir ? (
        <ul className="queue" id="on-air">
          <li data-caller={lineup.onAir.id}>
            <span>
              <strong>{lineup.onAir.name}</strong>: {lineup.onAir.topic}
            </span>
            <button onClick={act('/api/host/mic', { id: lineup.onAir.id, muted: !lineup.onAir.micCut })}>{lineup.onAir.micCut ? 'Restore microphone' : 'Cut microphone'}</button>
            <button onClick={act('/api/host/drop', { id: lineup.onAir.id })}>Drop</button>
          </li>
        </ul>
      ) : (
        <p className="muted">Nobody.</p>
      )}
      <h2>In line ({lineup.waiting.length})</h2>
      <ul className="queue" id="waiting">
        {lineup.waiting.map((c) => (
          <li key={c.id} data-caller={c.id}>
            <span>
              <strong>{c.name}</strong>: {c.topic}
            </span>
            <button disabled={lineup.onAir !== null} onClick={act('/api/host/on-air', { id: c.id })}>
              Put on air
            </button>
            <button onClick={act('/api/host/drop', { id: c.id })}>Remove</button>
          </li>
        ))}
      </ul>
    </>
  );
}

function GoLive() {
  const { state, disconnect } = useRoom();
  const camera = useCamera();
  const microphone = useMicrophone();
  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch(() => {});
    microphone.start().catch(() => {});
  }, [state, camera, microphone]);
  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Connecting...</p>;
  return (
    <p className="controls">
      <span className="tally">LIVE</span>
      <button onClick={() => void disconnect()}>End the show</button>
    </p>
  );
}
