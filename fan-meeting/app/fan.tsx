'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { RoomAudio, RoomProvider } from '@purpleume/react';

import { Countdown, post, Tiles, useEndsAt, usePublish } from './shared';

type Turn = { status: 'unused' | 'queued' | 'called' | 'live' | 'used'; name: string; position: number; turnSeconds: number; endsAt: number; now: number };

export function Fan() {
  const [turn, setTurn] = useState<Turn | null>(null);
  const [needTicket, setNeedTicket] = useState(false);
  const [offset, setOffset] = useState(0);

  const refresh = useCallback(async () => {
    const res = await fetch('/api/turn', { cache: 'no-store' });
    if (res.status === 401) return setNeedTicket(true);
    if (!res.ok) return;
    const t = (await res.json()) as Turn;
    setOffset(t.now - Date.now());
    setTurn(t);
    setNeedTicket(false);
  }, []);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 2000);
    return () => clearInterval(timer);
  }, [refresh]);

  if (needTicket || turn?.status === 'unused') return <Redeem onDone={refresh} again={turn?.status === 'unused'} />;
  if (!turn) return <p role="status">Loading...</p>;
  if (turn.status === 'queued') {
    return (
      <p role="status" id="waiting">
        Hello {turn.name}. You are number {turn.position} in the queue; each turn is {turn.turnSeconds} seconds. Keep this page open: your camera turns on when it is your
        turn.
      </p>
    );
  }
  if (turn.status === 'used') return <p role="status">Thank you for coming, {turn.name}!</p>;
  // called or live: it is this fan's turn.
  return (
    <RoomProvider getToken={async () => (await post('/api/token')).token as string} onDisconnected={() => void refresh()}>
      <Talk polledEndsAt={turn.endsAt} offset={offset} />
      <RoomAudio />
    </RoomProvider>
  );
}

function Talk({ polledEndsAt, offset }: { polledEndsAt: number; offset: number }) {
  usePublish();
  const endsAt = useEndsAt(polledEndsAt, offset);
  return (
    <>
      <p className="controls" role="status">
        It is your turn. <Countdown endsAt={endsAt} />
      </p>
      <Tiles />
    </>
  );
}

function Redeem({ onDone, again }: { onDone: () => Promise<void>; again: boolean }) {
  const [error, setError] = useState('');
  const [code, setCode] = useState('');
  useEffect(() => {
    // A ticket link: /?code=... The code is not a token; the server checks it.
    setCode(new URLSearchParams(location.search).get('code') ?? '');
  }, []);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    try {
      await post('/api/redeem', { code: data.get('code'), name: data.get('name') });
      history.replaceState(null, '', '/');
      await onDone();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <form onSubmit={(e) => void submit(e)} id="redeem">
      {again && <p>You were called but did not join in time. Your ticket is still good: queue again when you are ready.</p>}
      <label>
        Ticket code
        <input name="code" value={code} onChange={(e) => setCode(e.target.value)} required size={38} />
      </label>
      <label>
        Your name
        <input name="name" maxLength={30} required />
      </label>
      <button>Join the queue</button>
      {error && <span role="alert">{error}</span>}
    </form>
  );
}
