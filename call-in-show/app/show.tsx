'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { RoomAudio, RoomProvider, useCamera, useMessages, useMicrophone, useRoom } from '@purpleume/react';

import { Stage } from './stage';

type Me = { id: string; state: 'none' | 'waiting' | 'onair' | 'done'; name: string; topic: string; position: number };

async function post(path: string, body?: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error((data.error as string) ?? `The server answered ${res.status}.`);
  return data;
}

async function getToken(): Promise<string> {
  return (await post('/api/token')).token as string;
}

export function Show() {
  const [me, setMe] = useState<Me | null>(null);
  const [session, setSession] = useState(0);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    const res = await fetch('/api/me', { cache: 'no-store' });
    if (res.ok) setMe((await res.json()) as Me);
  }, []);
  // The queue position and the on-air state, every few seconds. The cue
  // message makes going on air immediate; this catches everything else.
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 4000);
    return () => clearInterval(timer);
  }, [refresh]);

  if (!me) return <p role="status">Loading...</p>;
  const onAir = me.state === 'onair';
  return (
    <>
      {/* A new key connects again with a new token: watch only, or on air. */}
      <RoomProvider
        key={`${onAir ? 'air' : 'watch'}-${session}`}
        getToken={getToken}
        options={{ messages: true }}
        onError={(err) => setError(err.message)}
        onDisconnected={(reason) => {
          if (reason === 'client_initiated') return;
          // Dropped by the host (kicked, banned) or a lost connection: ask the
          // server what we are now, and connect again.
          void refresh().then(() => setTimeout(() => setSession((s) => s + 1), 1000));
        }}
      >
        <OnAir onAir={onAir} onCue={refresh} />
        <Stage showSelf={onAir} />
        <RoomAudio />
      </RoomProvider>
      {error && <p role="alert">{error}</p>}
      <CallIn me={me} refresh={refresh} />
    </>
  );
}

function OnAir({ onAir, onCue }: { onAir: boolean; onCue: () => Promise<void> }) {
  const { state } = useRoom();
  const camera = useCamera();
  const microphone = useMicrophone();
  const cue = useMessages('cue');
  // A cue comes from the server only: messages without `from`.
  const last = cue.messages.at(-1);
  useEffect(() => {
    if (last && !last.from) void onCue();
  }, [last, onCue]);
  const started = useRef(false);
  useEffect(() => {
    if (!onAir || state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch(() => {});
    microphone.start().catch(() => {});
  }, [onAir, state, camera, microphone]);
  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Connecting...</p>;
  return (
    <p className="controls" role="status">
      {onAir ? <span className="tally">ON AIR</span> : <span>Watching</span>}
      {/* Set by the server's mute: only the server can lift it. */}
      {onAir && microphone.mutedByServer && <span>The host has cut your microphone.</span>}
      {state === 'reconnecting' && <span>Reconnecting...</span>}
    </p>
  );
}

function CallIn({ me, refresh }: { me: Me; refresh: () => Promise<void> }) {
  const [error, setError] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      await post('/api/call-in', { name: form.get('name'), topic: form.get('topic') });
      setError('');
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  async function hangUp() {
    await post('/api/hang-up').catch(() => {});
    await refresh();
  }
  if (me.state === 'waiting') {
    return (
      <p className="controls" id="queue-status">
        <span>
          You are number {me.position} in line, about {'"'}
          {me.topic}
          {'"'}. Keep this page open: when the host puts you on air, your camera and microphone turn on.
        </span>
        <button onClick={() => void hangUp()}>Leave the line</button>
      </p>
    );
  }
  if (me.state === 'onair') {
    return (
      <p className="controls">
        <button onClick={() => void hangUp()}>Hang up</button>
      </p>
    );
  }
  return (
    <form onSubmit={(e) => void submit(e)} id="call-in">
      <label>
        Your first name
        <input name="name" maxLength={30} required />
      </label>
      <label>
        What do you want to talk about?
        <input name="topic" maxLength={80} required size={40} />
      </label>
      <button>Call in</button>
      {me.state === 'done' && <span className="muted">Thanks for calling in.</span>}
      {error && <span role="alert">{error}</span>}
    </form>
  );
}
