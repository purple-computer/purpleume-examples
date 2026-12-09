'use client';

import { useEffect, useReducer, useRef, useState } from 'react';
import { PurpleumeError, Room } from '@purpleume/rtc';
import type { LocalParticipant, RemoteParticipant, RoomEventName } from '@purpleume/rtc';

import { REASONS, type Reason } from '@/lib/rules';
import { Media } from './media';

const REFRESH_ON: RoomEventName[] = ['participantJoined', 'participantLeft', 'trackPublished', 'trackUnpublished', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'reconnecting', 'reconnected', 'playbackBlocked'];

export function Call({ room: roomName, onLeave }: { room: string; onLeave: (why: string) => void }) {
  const [room, setRoom] = useState<Room | null>(null);
  const [notice, setNotice] = useState('');
  const [warning, setWarning] = useState('');
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const started = useRef(false);
  const leave = useRef(onLeave);
  leave.current = onLeave;

  useEffect(() => {
    const onLeave = (why: string) => leave.current(why);
    if (started.current) return;
    started.current = true;
    let r: Room | undefined;
    // Asked to join and again on every reconnect: a banned user gets no new token.
    const getToken = async () => {
      const res = await fetch('/api/token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ room: roomName }) });
      const body = await res.json().catch(() => ({}));
      if (res.status === 403 && body.until) throw new Error(`You are banned until ${new Date(body.until).toLocaleString()}.`);
      if (!res.ok) throw new Error(body.error ?? `The server answered ${res.status}.`);
      return body.token as string;
    };
    (async () => {
      try {
        // messages: true, to receive a warning from staff.
        r = await Room.connect(await getToken(), { getToken, messages: true });
      } catch (err) {
        return onLeave(err instanceof PurpleumeError ? `${err.code}: ${err.message}` : (err as Error).message);
      }
      setRoom(r);
      for (const e of REFRESH_ON) r.on(e, refresh);
      r.on('participantLeft', ({ participant, reason }) => {
        if (reason === 'kicked' || reason === 'banned') setNotice(`${participant.name ?? participant.identity} was removed from the room.`);
      });
      r.on('message', ({ topic, payload, from }) => {
        // Only your server sends warnings: no `from`.
        if (topic === 'warning' && !from) setWarning(payload.slice(0, 300));
      });
      r.on('disconnected', ({ reason }) => {
        onLeave(reason === 'kicked' ? 'You were removed from the room.' : reason === 'client_initiated' ? '' : `The call ended: ${reason}.`);
      });
      try {
        await r.localParticipant.publishCamera();
        await r.localParticipant.publishMicrophone();
      } catch (err) {
        setNotice(`Camera or microphone: ${err instanceof PurpleumeError ? err.code : String(err)}`);
      }
    })();
    return () => void r?.disconnect();
  }, [roomName]);

  if (!room) return <p role="status">Connecting...</p>;
  const people = [room.localParticipant, ...room.remoteParticipants.values()];
  return (
    <main>
      <p role="status" id="status">
        {room.state === 'reconnecting' ? 'Reconnecting...' : `In ${roomName}`} · {people.length} here
        {notice && (
          <span className="note" id="notice">
            {' '}
            {notice}
          </span>
        )}
      </p>
      {warning && (
        <p className="warning" id="warning">
          {warning}
        </p>
      )}
      <div className="controls">
        <button onClick={() => void room.disconnect()}>Leave</button>
        {room.playbackBlockedElements.length > 0 && <button onClick={() => void room.resumePlayback().then(refresh)}>Play sound</button>}
      </div>
      <div className="tiles">
        {people.map((p) => (
          <Tile key={p.identity} participant={p} room={roomName} onReported={setNotice} />
        ))}
      </div>
    </main>
  );
}

function Tile({ participant: p, room, onReported }: { participant: LocalParticipant | RemoteParticipant; room: string; onReported: (note: string) => void }) {
  const [open, setOpen] = useState(false);
  const camera = p.getPublication('camera');
  const microphone = p.getPublication('microphone');

  async function report(form: FormData) {
    const res = await fetch('/api/report', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ room, identity: p.identity, reason: form.get('reason'), comment: form.get('comment') }),
    });
    const body = await res.json().catch(() => ({}));
    setOpen(false);
    onReported(res.ok ? `Thank you, your report about ${p.name} was sent.` : `The report did not go through: ${body.error ?? res.status}.`);
  }

  return (
    <figure data-identity={p.identity} data-name={p.name}>
      {camera?.track && !camera.muted ? <Media track={camera.track} /> : <div className="no-video" />}
      {!p.isLocal && microphone?.track && <Media track={microphone.track} />}
      <figcaption>
        {p.isLocal ? `${p.name} (you)` : p.name}{' '}
        {!p.isLocal && (
          <button className="report" onClick={() => setOpen(!open)}>
            Report
          </button>
        )}
      </figcaption>
      {open && (
        <form action={report} className="report-form">
          <select name="reason" aria-label="Reason" defaultValue="harassment">
            {(Object.keys(REASONS) as Reason[]).map((r) => (
              <option key={r} value={r}>
                {REASONS[r]}
              </option>
            ))}
          </select>
          <input name="comment" maxLength={500} placeholder="What happened (optional)" aria-label="Comment" />
          <button>Send report</button>
        </form>
      )}
    </figure>
  );
}
