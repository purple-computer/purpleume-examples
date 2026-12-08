'use client';

import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { PurpleumeError, Room } from '@purpleume/rtc';
import type { LocalParticipant, RemoteParticipant, RoomEventName, Track } from '@purpleume/rtc';

import type { ReadingView } from '@/lib/views';

type Role = 'reader' | 'client';

// The room object changes in place. These are the events after which the page
// has something new to show.
const REFRESH_ON: RoomEventName[] = [
  'participantJoined',
  'participantLeft',
  'trackPublished',
  'trackUnpublished',
  'trackSubscribed',
  'trackUnsubscribed',
  'trackMuted',
  'moderation',
  'trackModerationStatus',
  'reconnecting',
  'reconnected',
  'playbackBlocked',
];

/**
 * The reading page for either side: the status, the minutes so far and the
 * call. The minutes come from the server, which counts them from purpleUMe's
 * webhooks; the page only shows them.
 */
export function Reading({ readingId, role }: { readingId: string; role: Role }) {
  const [view, setView] = useState<ReadingView | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [room, setRoom] = useState<Room | null>(null);
  const [joining, setJoining] = useState(false);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const current = useRef<Room | null>(null);
  const base = `/api/readings/${readingId}`;

  const load = useCallback(async () => {
    const res = await fetch(`${base}?as=${role}`);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status !== 429) setError(body.error ?? `The server answered ${res.status}.`);
      return;
    }
    setView(body);
    setError('');
  }, [base, role]);

  // Every 3 seconds while waiting for Stripe, every 5 during the reading,
  // every 15 after it. Each request also lets the server end readings whose
  // minutes are used up and charge ended ones.
  const pace = !view ? 3000 : view.status === 'pending' ? 3000 : view.ended && view.billedMinutes !== null ? 15_000 : 5000;
  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), pace);
    return () => clearInterval(id);
  }, [load, pace]);

  const getToken = useCallback(async (): Promise<string> => {
    const res = await fetch(`${base}/token?as=${role}`, { method: 'POST' });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(tokenError(body.error, res.status));
    return body.token;
  }, [base, role]);

  async function join(): Promise<void> {
    setJoining(true);
    setNote('');
    try {
      const r = await Room.connect(await getToken(), { getToken });
      current.current = r;
      setRoom(r);
      for (const event of REFRESH_ON) r.on(event, refresh);
      r.on('disconnected', ({ reason, error }) => {
        current.current = null;
        setRoom(null);
        if (spendingLimit(error)) setNote(SPENDING_LIMIT_NOTE[role]);
        else if (reason === 'room_closed') setNote('The reading has ended.');
        else if (reason !== 'client_initiated') setNote(`The call ended: ${reason}.`);
        void load();
      });
      await r.localParticipant.publishCamera();
      await r.localParticipant.publishMicrophone();
    } catch (err) {
      if (spendingLimit(err)) setNote(SPENDING_LIMIT_NOTE[role]);
      else setNote(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : String(err instanceof Error ? err.message : err));
    } finally {
      setJoining(false);
    }
  }

  async function leave(): Promise<void> {
    const r = current.current;
    current.current = null;
    setRoom(null);
    // disconnect() tells the server at once, so the other person sees us leave.
    if (r) await r.disconnect();
  }

  async function end(): Promise<void> {
    await leave();
    await fetch(`${base}/end?as=${role}`, { method: 'POST' });
    void load();
  }

  // Leaving the page leaves the call and turns the camera off.
  useEffect(() => () => void current.current?.disconnect(), []);

  // When the server says the reading has ended (its minutes are used up, or
  // the other side ended it), the page leaves the call by itself. The server
  // closes the room as well, for anyone whose page does not.
  useEffect(() => {
    if (room && view?.ended) void leave();
  });

  if (error && !view) return <p role="alert">{error === 'no such reading' ? 'This reading does not exist, or it was started in another browser.' : error}</p>;
  if (!view) return <p>Loading...</p>;

  const peer = room ? [...room.remoteParticipants.values()][0] : undefined;
  const other = role === 'reader' ? view.clientName : 'The reader';
  const left = Math.max(0, view.maxMinutes * 60 - view.togetherSeconds);

  return (
    <>
      <dl className="booking">
        {role === 'reader' && (
          <>
            <dt>Client</dt>
            <dd>{view.clientName}</dd>
          </>
        )}
        <dt>Price</dt>
        <dd>
          {money(view.pricePerMinute, view.currency)} a minute, up to {view.maxMinutes} minutes ({money(view.pricePerMinute * view.maxMinutes, view.currency)} held on the card)
        </dd>
        <dt>Status</dt>
        <dd role="status" data-status={view.status}>
          {statusText(view)}
        </dd>
        {view.status !== 'pending' && view.status !== 'expired' && (
          <>
            <dt>Together</dt>
            <dd data-testid="together">
              {clock(view.togetherSeconds)}, {view.minutesSoFar} {view.minutesSoFar === 1 ? 'minute' : 'minutes'} so far
              {!view.ended && view.togetherSeconds > 0 && <>, {clock(left)} left</>}
            </dd>
          </>
        )}
      </dl>

      {view.status === 'pending' && view.checkoutUrl && (
        <p>
          Closed the payment page? <a href={view.checkoutUrl}>Go back to the payment</a>.
        </p>
      )}

      {note && <p className="note">{note}</p>}

      {view.status === 'authorized' && !view.ended && !room && (
        <p className="controls">
          <button onClick={() => void join()} disabled={joining}>
            {joining ? 'Joining...' : 'Join the reading'}
          </button>
          <button onClick={() => void end()}>{view.togetherSeconds > 0 ? 'End the reading' : 'Cancel the reading'}</button>
        </p>
      )}

      {room && (
        <>
          <div className="controls">
            <button onClick={() => void end()}>End the reading</button>
            {room.playbackBlockedElements.length > 0 && (
              // Some browsers do not play sound until the user clicks something.
              <button onClick={() => void room.resumePlayback().then(refresh)}>Play sound</button>
            )}
            <span>
              {room.state === 'reconnecting' ? 'Reconnecting...' : peer ? 'Connected. Minutes count while you are both here.' : `Waiting for ${other} to join...`}
            </span>
          </div>
          {moderationPaused(room) && (
            <p role="status" className="paused">
              Moderation is paused, so video in this call is not being checked right now.
            </p>
          )}
          <div className="stage">
            <Tile participant={peer} label={other} />
            <Tile participant={room.localParticipant} label="You" />
          </div>
        </>
      )}
    </>
  );
}

const SPENDING_LIMIT_NOTE: Record<Role, string> = {
  reader: 'The call is not available: your purpleUMe account reached its monthly spending limit. Raise the limit in the dashboard, then join again.',
  client: 'The call is not available right now: this site reached its monthly spending limit. Please contact the reader.',
};

/** Joins are refused, and open rooms closed, once the account reaches its spending limit. */
function spendingLimit(err: unknown): boolean {
  return err instanceof PurpleumeError && (err.reason === 'spending_limit' || err.limit === 'spending_limit');
}

/**
 * The account's moderation is paused (the Free plan's monthly limit, or a
 * sign-up under review): no video is analysed until it resumes. See the README.
 */
function moderationPaused(room: Room): boolean {
  const people = [room.localParticipant, ...room.remoteParticipants.values()];
  return people.some((p) => p.getPublication('camera')?.moderation === 'paused');
}

function statusText(view: ReadingView): string {
  if (view.status === 'pending') return 'Waiting for Stripe to confirm the hold on the card...';
  if (view.status === 'expired') return 'The payment was not completed in time.';
  if (view.status === 'charged') return `Ended. ${view.billedMinutes} ${view.billedMinutes === 1 ? 'minute' : 'minutes'} charged: ${money(view.amount ?? 0, view.currency)}.`;
  if (view.status === 'released') return 'Ended. Nothing was charged, and the hold on the card was released.';
  if (view.ended) return 'Ended. The charge is being worked out...';
  if (view.inRoom.length === 2) return 'In progress.';
  return 'Paid by hold. Join when you are ready; minutes count only while you are both in the call.';
}

function tokenError(code: string | undefined, status: number): string {
  if (code === 'ended') return 'The reading has ended.';
  if (code === 'not_authorized') return 'The payment is not confirmed yet.';
  return code ?? `The server answered ${status}.`;
}

/** An amount in the smallest unit of its currency, written out (cents for usd, yen for jpy). */
export function money(minor: number, currency: string): string {
  const f = new Intl.NumberFormat([], { style: 'currency', currency });
  return f.format(minor / 10 ** (f.resolvedOptions().maximumFractionDigits ?? 2));
}

function clock(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function Tile({ participant, label }: { participant: LocalParticipant | RemoteParticipant | undefined; label: string }) {
  const camera = participant?.getPublication('camera');
  const microphone = participant?.getPublication('microphone');
  // purpleUMe blurs or blacks out flagged video by itself (see the README).
  // These are only the words next to it.
  const flagged = camera?.moderation === 'flagged';
  return (
    <figure data-moderation={camera?.moderation ?? 'none'}>
      {camera?.track && !camera.muted ? <Media track={camera.track} /> : <div className="no-video" />}
      {/* You do not hear yourself. */}
      {participant && !participant.isLocal && microphone?.track && <Media track={microphone.track} />}
      <figcaption>
        {label}
        {flagged && (participant?.isLocal ? ' - your video is hidden by moderation' : ' - hidden by moderation')}
      </figcaption>
    </figure>
  );
}

function Media({ track }: { track: Track }) {
  const ref = useRef<HTMLVideoElement & HTMLAudioElement>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    track.attach(element);
    return () => {
      track.detach(element);
    };
  }, [track]);

  return track.kind === 'video' ? <video ref={ref} playsInline muted /> : <audio ref={ref} />;
}
