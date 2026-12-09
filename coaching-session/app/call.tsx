'use client';

import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { PurpleumeError, Room } from '@purpleume/rtc';
import type { LocalParticipant, RemoteParticipant, RoomEventName, Track } from '@purpleume/rtc';

import type { Side } from '@/lib/attendance';
import type { BookingView } from '@/lib/views';

type Role = 'coach' | 'client';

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
  'reconnecting',
  'reconnected',
  'playbackBlocked',
];

/**
 * The session page for either side: the booking's status, a countdown,
 * the call with screen share, the attendance (coach) and the summary (client). Everything it may do comes from the server; the page only
 * shows the times the server sent.
 */
export function CoachingCall({ bookingId, role }: { bookingId: string; role: Role }) {
  const [view, setView] = useState<BookingView | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [room, setRoom] = useState<Room | null>(null);
  const [joining, setJoining] = useState(false);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  // The server's clock minus this computer's, so that the countdown is right
  // even when this computer's clock is not.
  const skew = useRef(0);
  const current = useRef<Room | null>(null);
  const base = `/api/bookings/${bookingId}`;

  const load = useCallback(async () => {
    const res = await fetch(`${base}?as=${role}`);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status !== 429) setError(body.error ?? `The server answered ${res.status}.`);
      return;
    }
    skew.current = body.now - Date.now();
    setView(body);
    setError('');
  }, [base, role]);

  // Asked often while the payment is pending (the webhook may arrive any
  // second), and every 20 seconds after that. Each request also lets the
  // server close rooms whose time is over.
  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), view?.status === 'pending' ? 3000 : 20_000);
    return () => clearInterval(id);
  }, [load, view?.status]);

  // Ticks every second for the countdown.
  useEffect(() => {
    const id = setInterval(refresh, 1000);
    return () => clearInterval(id);
  }, []);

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
        else if (reason === 'room_closed') setNote('The session has ended.');
        else if (reason !== 'client_initiated') setNote(`The call ended: ${reason}.`);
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

  async function toggleScreen(): Promise<void> {
    const r = current.current;
    if (!r) return;
    setNote('');
    try {
      if (r.localParticipant.getPublication('screen')) await r.localParticipant.unpublish('screen');
      // Must run in the click: browsers open the screen picker only then.
      else await r.localParticipant.publishScreen({ contentHint: 'detail' });
    } catch (err) {
      // The user closed the picker without choosing: nothing to say.
      if (!(err instanceof PurpleumeError && err.code === 'device_permission_denied')) setNote(err instanceof Error ? err.message : String(err));
    }
    refresh();
  }

  async function leave(): Promise<void> {
    const r = current.current;
    current.current = null;
    setRoom(null);
    // disconnect() tells the server at once, so the other person sees us leave.
    if (r) await r.disconnect();
  }

  // Leaving the page leaves the call and turns the camera off.
  useEffect(() => () => void current.current?.disconnect(), []);

  const now = Date.now() + skew.current;

  // At the end the page leaves by itself. The server closes the room as well
  // (lib/close-rooms.ts), for anyone whose page does not.
  useEffect(() => {
    if (room && view && now >= view.end) {
      void leave();
      setNote('The session has ended.');
    }
  });

  if (error && !view) return <p role="alert">{error === 'no such booking' ? 'This booking does not exist, or it was made in another browser.' : error}</p>;
  if (!view) return <p>Loading...</p>;

  const open = view.status === 'paid' && now >= view.joinFrom && now < view.end - 60_000;
  const peer = room ? [...room.remoteParticipants.values()][0] : undefined;
  // A shared screen, from either side, is shown large. Sharing that the user
  // stopped from the browser's own bar is unpublished by the SDK.
  const myScreen = room?.localParticipant.getPublication('screen');
  const theirScreen = peer?.getPublication('screen');
  const screen = theirScreen?.track ?? myScreen?.track;
  const other = role === 'coach' ? view.clientName : 'Coach';

  return (
    <>
      <dl className="booking">
        <dt>When</dt>
        <dd>
          {formatTime(view.start)} to {new Date(view.end).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} ({zoneName()})
        </dd>
        {role === 'coach' && (
          <>
            <dt>Client</dt>
            <dd>{view.clientName}</dd>
          </>
        )}
        {view.attendance && (
          <>
            <dt>Coach</dt>
            <dd data-attendance="coach">{sideText(view.attendance.coach)}</dd>
            <dt>Client</dt>
            <dd data-attendance="client">{sideText(view.attendance.client)}</dd>
            <dt>Together</dt>
            <dd data-attendance="together">{minutes(view.attendance.togetherMs)}</dd>
          </>
        )}
        <dt>Status</dt>
        <dd role="status" data-status={view.status}>
          {statusText(view, now)}
        </dd>
      </dl>

      {view.status === 'pending' && view.checkoutUrl && (
        <p>
          Closed the payment page? <a href={view.checkoutUrl}>Go back to the payment</a>.
        </p>
      )}

      {note && <p className="note">{note}</p>}

      {view.summary && (
        <section className="summary">
          <h2>Summary from your coach</h2>
          <p>{view.summary}</p>
        </section>
      )}

      {view.status === 'paid' && !room && now < view.end && (
        <button onClick={() => void join()} disabled={!open || joining}>
          {joining ? 'Joining...' : 'Join the call'}
        </button>
      )}

      {room && (
        <>
          <div className="controls">
            <button onClick={() => void leave()}>Leave</button>
            <button onClick={() => void toggleScreen()} aria-pressed={!!myScreen}>
              {myScreen ? 'Stop sharing' : 'Share screen'}
            </button>
            {room.playbackBlockedElements.length > 0 && (
              // Some browsers do not play sound until the user clicks something.
              <button onClick={() => void room.resumePlayback().then(refresh)}>Play sound</button>
            )}
            <span>
              {room.state === 'reconnecting' ? 'Reconnecting...' : peer ? 'Connected.' : `Waiting for ${other} to join...`}
            </span>
          </div>
          {screen && (
            <figure className="screen" data-from={theirScreen?.track ? 'peer' : 'me'}>
              <Media track={screen} />
              <figcaption>{theirScreen?.track ? `${other}'s screen` : 'Your screen'}</figcaption>
            </figure>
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
  coach: 'The call is not available: your purpleUMe account reached its monthly spending limit. Raise the limit in the dashboard, then join again.',
  client: 'The call is not available right now: this site reached its monthly spending limit. Please contact the coach.',
};

/** Joins are refused, and open rooms closed, once the account reaches its spending limit. */
function spendingLimit(err: unknown): boolean {
  return err instanceof PurpleumeError && (err.reason === 'spending_limit' || err.limit === 'spending_limit');
}

function statusText(view: BookingView, now: number): string {
  if (view.status === 'pending') return 'Waiting for Stripe to confirm the payment...';
  if (view.status === 'expired') return 'The payment was not completed in time, so the slot was released.';
  if (now >= view.end) return 'Paid. The session has ended.';
  if (now >= view.start) return `Paid. In progress, ${duration(view.end - now)} left.`;
  if (now >= view.joinFrom) return `Paid. Starts in ${duration(view.start - now)}. You can join now.`;
  return `Paid. Starts in ${duration(view.start - now)}. You can join ${Math.round((view.start - view.joinFrom) / 60_000)} minutes before the start.`;
}

function sideText(side: Side): string {
  const at = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (side.arrival === 'waiting') return 'Not here yet.';
  if (side.arrival === 'no_show') return 'No-show: did not join within 10 minutes of the start.';
  const parts = [`${side.arrival === 'late' ? 'Late, joined' : 'Joined'} ${at(side.firstJoined ?? 0)}`];
  if (side.here) parts.push('in the room now');
  else if (side.lastLeft) parts.push(`left ${at(side.lastLeft)}`);
  parts.push(`${minutes(side.ms)} in the room`);
  return `${parts.join(', ')}.`;
}

function minutes(ms: number): string {
  const m = Math.floor(ms / 60_000);
  return m < 1 ? 'under a minute' : `${m} min`;
}

function tokenError(code: string | undefined, status: number): string {
  if (code === 'too_early') return 'It is too early to join.';
  if (code === 'ended') return 'The session has ended.';
  if (code === 'not_paid') return 'The booking is not paid.';
  return code ?? `The server answered ${status}.`;
}

/** This browser's time zone, such as "Asia/Tokyo". Every time on the pages is shown in it. */
export function zoneName(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export function formatTime(ms: number): string {
  return new Date(ms).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h} h ${m} min`;
  if (m > 0) return `${m} min ${sec} s`;
  return `${sec} s`;
}

function Tile({ participant, label }: { participant: LocalParticipant | RemoteParticipant | undefined; label: string }) {
  const camera = participant?.getPublication('camera');
  const microphone = participant?.getPublication('microphone');
  return (
    <figure>
      {camera?.track && !camera.muted ? <Media track={camera.track} /> : <div className="no-video" />}
      {/* You do not hear yourself. */}
      {participant && !participant.isLocal && microphone?.track && <Media track={microphone.track} />}
      <figcaption>{label}</figcaption>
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
