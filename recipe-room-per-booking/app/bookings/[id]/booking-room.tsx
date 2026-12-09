'use client';

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { RoomAudio, RoomProvider, useCamera, useMicrophone, useParticipants, useRoom, VideoTrack, type ParticipantState } from '@purpleume/react';

interface Status {
  startsAt: number;
  endsAt: number;
  window: 'early' | 'open' | 'ended';
  closed: boolean;
  attendance: { identity: string; firstJoin: number; lastLeave: number | null; seconds: number }[];
  now: number;
}

const EARLY_MS = 10 * 60_000;

export function BookingRoom({ id, names }: { id: string; names: Record<string, string> }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [joined, setJoined] = useState(false);
  const [note, setNote] = useState('');
  const [clock, setClock] = useState(() => Date.now());

  const load = useCallback(async () => {
    const res = await fetch(`/api/bookings/${id}`);
    if (res.ok) setStatus(await res.json());
  }, [id]);
  useEffect(() => {
    void load();
    const poll = setInterval(() => void load(), 15_000);
    const tick = setInterval(() => setClock(Date.now()), 1000);
    return () => (clearInterval(poll), clearInterval(tick));
  }, [load]);

  // Every token comes from the token route: to join, and on each reconnect.
  const getToken = useCallback(async () => {
    const res = await fetch(`/api/bookings/${id}/token`, { method: 'POST' });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error ?? `The server answered ${res.status}.`);
    return body.token as string;
  }, [id]);

  if (!status) return <p>Loading...</p>;
  // Only a hint: the token route decides.
  const opensIn = status.startsAt - EARLY_MS - clock;
  const open = opensIn <= 0 && clock < status.endsAt && !status.closed;

  return (
    <>
      {joined ? (
        <RoomProvider
          getToken={getToken}
          onError={(err) => (setJoined(false), setNote(err.message))}
          onDisconnected={(reason) => {
            setJoined(false);
            setNote(reason === 'room_closed' ? 'The booked time is over; the room was closed.' : reason === 'client_initiated' ? '' : `The call ended: ${reason}.`);
            void load();
          }}
        >
          <Room endsAt={status.endsAt} clock={clock} />
          <RoomAudio />
        </RoomProvider>
      ) : (
        <p className="controls">
          <button disabled={!open} onClick={() => (setNote(''), setJoined(true))}>
            Join the call
          </button>
          <span className="muted">{open ? `Open until the end of the slot.` : clock >= status.endsAt || status.closed ? 'This booking has ended.' : `Opens in ${duration(opensIn)}.`}</span>
        </p>
      )}
      {note && <p role="status">{note}</p>}
      <h2>Who was there</h2>
      {status.attendance.length === 0 ? (
        <p className="muted">Filled in from the participant.joined and participant.left webhooks.</p>
      ) : (
        <ul>
          {status.attendance.map((a) => (
            <li key={a.identity}>
              {names[a.identity] ?? a.identity}: joined {new Date(a.firstJoin).toLocaleTimeString()}, {a.lastLeave ? `left ${new Date(a.lastLeave).toLocaleTimeString()}` : 'still in'}, {duration(a.seconds * 1000)} in all
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Room({ endsAt, clock }: { endsAt: number; clock: number }) {
  const { state, disconnect } = useRoom();
  const participants = useParticipants();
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
    <>
      <p className="controls">
        <button onClick={() => void disconnect()}>Leave</button>
        <span role="status">{state === 'reconnecting' ? 'Reconnecting...' : `${duration(Math.max(0, endsAt - clock))} left`}</span>
      </p>
      <div className="tiles">
        {participants.map((p) => (
          <Tile key={p.identity} participant={p} />
        ))}
      </div>
    </>
  );
}

const Tile = memo(function Tile({ participant: p }: { participant: ParticipantState }) {
  return (
    <figure data-identity={p.identity}>
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} /> : <div className="off">Camera off</div>}
      <figcaption>{p.isLocal ? `${p.name ?? p.identity} (you)` : (p.name ?? p.identity)}</figcaption>
    </figure>
  );
});

function duration(ms: number): string {
  const s = Math.ceil(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h} h ${m} min` : m ? `${m} min ${s % 60} s` : `${s % 60} s`;
}
