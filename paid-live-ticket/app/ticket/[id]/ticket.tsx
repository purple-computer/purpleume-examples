'use client';

import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { Room } from '@purpleume/rtc';

import { StageGrid, message, onStage, post, spendingLimit, watchRoom } from '../../stage-view';

type Doors = { open: true; closesAt: number | null } | { open: false; why: 'not_yet' | 'over'; opensAt: number | null };
type View = { status: 'pending' | 'paid' | 'expired' | 'refunded'; title: string; startsAt: number | null; doors: Doors; now: number };

const SPENDING_LIMIT_NOTE = 'The show is not available right now: this site reached its monthly spending limit. Try again later.';

/**
 * The ticket's page: its status, then the show. Everything it may do comes
 * from the server; the page only shows what the server said.
 */
export function Ticket({ id }: { id: string }) {
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [room, setRoom] = useState<Room | null>(null);
  const [joining, setJoining] = useState(false);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const current = useRef<Room | null>(null);
  const base = `/api/tickets/${id}`;

  const load = useCallback(async () => {
    const res = await fetch(base, { cache: 'no-store' });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status !== 429) setError(body.error ?? `The server answered ${res.status}.`);
      return;
    }
    setView(body);
    setError('');
  }, [base]);

  // Often while the payment is being confirmed (the webhook may arrive any
  // second, and may arrive after the buyer is back from Checkout), then every
  // 30 seconds, so the page notices when the doors open.
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), view?.status === 'pending' ? 3000 : 30_000);
    return () => clearInterval(timer);
  }, [load, view?.status]);

  // getToken: the SDK asks for a new token when it reconnects. The server
  // checks the ticket again each time.
  const getToken = useCallback(async (): Promise<string> => {
    const res = await post(`${base}/token`);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error ?? `The server answered ${res.status}.`);
    return body.token;
  }, [base]);

  async function watch(): Promise<void> {
    setJoining(true);
    setNote('');
    try {
      const r = await Room.connect(await getToken(), { getToken });
      current.current = r;
      watchRoom(r, refresh);
      r.on('disconnected', ({ reason, error }) => {
        current.current = null;
        setRoom(null);
        if (spendingLimit(error)) setNote(SPENDING_LIMIT_NOTE);
        // One device per ticket: the same ticket joined somewhere else.
        else if (reason === 'replaced') setNote('This ticket started playing on another device.');
        // The ticket was refunded, or the room was closed.
        else if (reason === 'kicked' || reason === 'room_closed') void load().then(() => setNote(`The show stopped for this ticket (${reason}).`));
        else setNote(`Disconnected: ${reason}${error?.reason ? ` (${error.reason})` : ''}.`);
      });
      setRoom(r);
    } catch (err) {
      setNote(spendingLimit(err) ? SPENDING_LIMIT_NOTE : `Could not connect: ${message(err)}`);
      void load();
    } finally {
      setJoining(false);
    }
  }

  // Leaving the page leaves the room.
  useEffect(() => {
    return () => void current.current?.disconnect();
  }, []);

  if (error) return <p role="alert">{error}</p>;
  if (!view) return <p>Loading...</p>;

  return (
    <>
      <h1>{view.title}</h1>
      <p role="status" className="status">
        {statusLine(view)}
        {note && <span className="note"> {note}</span>}
      </p>
      <div className="controls">
        {!room && view.status === 'paid' && view.doors.open && (
          <button disabled={joining} onClick={() => void watch()}>
            {joining ? 'Joining...' : 'Watch'}
          </button>
        )}
        {room && room.playbackBlockedElements.length > 0 && (
          // Some browsers play no sound until the viewer clicks something.
          <button onClick={() => void room.resumePlayback().then(refresh)}>Tap to play sound</button>
        )}
        {room && <button onClick={() => void room.disconnect()}>Leave</button>}
      </div>
      {room && <StageGrid room={room} people={onStage(room, ['studio', 'host'])} empty="Waiting for the performer to go live." />}
    </>
  );
}

function statusLine(view: View): string {
  switch (view.status) {
    case 'pending':
      return 'Confirming your payment...';
    case 'expired':
      return 'The payment was not completed. Buy a ticket again from the event page.';
    case 'refunded':
      return 'This ticket was refunded.';
  }
  if (view.doors.open) return 'Your ticket is ready.';
  if (view.doors.why === 'over') return 'The show is over. Thank you for watching.';
  return `Your ticket is ready. The doors open at ${new Date(view.doors.opensAt ?? 0).toLocaleString()}.`;
}
