'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { RoomAudio, RoomProvider, useRoom } from '@purpleume/react';

import { Countdown, post, Tiles, useEndsAt, usePublish } from '../shared';

type Fan = { id: string; name: string; status: string; endsAt: number };
type State = { current: Fan | null; queued: Fan[]; paused: boolean; now: number };
type TicketRow = { id: string; link: string; status: string; name: string; turnSeconds: number };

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
  const [state, setState] = useState<State>({ current: null, queued: [], paused: false, now: Date.now() });
  const [offset, setOffset] = useState(0);
  const [tickets, setTickets] = useState<TicketRow[]>([]);
  const [error, setError] = useState('');
  const refresh = useCallback(async () => {
    const res = await fetch('/api/host/state', { cache: 'no-store' });
    if (!res.ok) return;
    const s = (await res.json()) as State;
    setOffset(s.now - Date.now());
    setState(s);
  }, []);
  const loadTickets = useCallback(async () => {
    const res = await fetch('/api/host/tickets', { cache: 'no-store' });
    if (res.ok) setTickets(((await res.json()) as { tickets: TicketRow[] }).tickets);
  }, []);
  // The talent's page polls too: each poll moves the event on.
  useEffect(() => {
    void refresh();
    void loadTickets();
    const timer = setInterval(() => void refresh(), 2000);
    return () => clearInterval(timer);
  }, [refresh, loadTickets]);
  const act = (path: string, body: unknown) => async () => {
    try {
      await post(path, body);
      setError('');
    } catch (err) {
      setError((err as Error).message);
    }
    await refresh();
    await loadTickets();
  };
  async function issue(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    await act('/api/host/tickets', { count: Number(data.get('count')), turnSeconds: Number(data.get('turnSeconds')) })();
  }

  return (
    <>
      {live ? (
        <RoomProvider getToken={async () => (await post('/api/host/token')).token as string} onError={(err) => setError(err.message)} onDisconnected={() => setLive(false)}>
          <InRoom current={state.current} offset={offset} />
          <RoomAudio />
        </RoomProvider>
      ) : (
        <p className="controls">
          <button onClick={() => setLive(true)}>Start the event</button>
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <h2>Staff</h2>
      <p className="controls" id="staff">
        <span>Now: {state.current ? `${state.current.name} (${state.current.status})` : 'nobody'}</span>
        {state.current && <button onClick={act('/api/host/control', { action: 'end' })}>End this turn now</button>}
        <button onClick={act('/api/host/control', { action: state.paused ? 'resume' : 'pause' })}>{state.paused ? 'Resume the queue' : 'Pause the queue'}</button>
      </p>
      <p>
        Queue ({state.queued.length}): {state.queued.map((f) => f.name).join(', ') || <span className="muted">empty</span>}
      </p>
      <form onSubmit={(e) => void issue(e)}>
        <label>
          Tickets
          <input name="count" type="number" min={1} max={50} defaultValue={3} />
        </label>
        <label>
          Seconds per turn
          <input name="turnSeconds" type="number" min={15} max={600} defaultValue={60} />
        </label>
        <button>Issue tickets</button>
      </form>
      <ul className="list" id="tickets">
        {tickets.map((t) => (
          <li key={t.id} data-status={t.status}>
            <span className="link">{t.link}</span>
            <span>
              {t.status}
              {t.name ? `, ${t.name}` : ''}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

function InRoom({ current, offset }: { current: Fan | null; offset: number }) {
  usePublish();
  const { state, disconnect } = useRoom();
  const endsAt = useEndsAt(current?.status === 'live' ? current.endsAt : 0, offset);
  return (
    <>
      <p className="controls">
        <span role="status">{state === 'connected' ? 'In the room' : 'Connecting...'}</span>
        {current ? (
          <>
            <span>
              With <strong>{current.name}</strong>
            </span>
            <Countdown endsAt={current.status === 'live' ? endsAt : 0} />
          </>
        ) : (
          <span className="muted">Waiting for the next fan.</span>
        )}
        <button onClick={() => void disconnect()}>Leave</button>
      </p>
      <Tiles />
    </>
  );
}
