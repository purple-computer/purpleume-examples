'use client';

// The meeting for both sides: the two videos, mute, camera off, the time left,
// and the two-minute warning the server sends on the topic "timer".
import { memo, useEffect, useRef, useState } from 'react';
import { PurpleumeError } from '@purpleume/rtc';
import { RoomAudio, RoomProvider, useCamera, useMessages, useMicrophone, useParticipants, useRoom, VideoTrack, type ParticipantState } from '@purpleume/react';

import { fetchJson } from './fetch-json';

export function describe(err: Error): string {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err.message;
}

export const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export function Meeting({ tokenPath, end, otherLabel, onEnded }: { tokenPath: string; end: number; otherLabel: string; onEnded: (text: string) => void }) {
  return (
    <RoomProvider
      getToken={async () => (await fetchJson<{ token: string }>(tokenPath, { method: 'POST' })).token}
      options={{ messages: true }}
      onError={(err) => onEnded(describe(err))}
      onDisconnected={(reason) => onEnded(reason === 'room_closed' ? 'The meeting has ended.' : reason === 'client_initiated' ? 'You left the meeting.' : `The connection ended: ${reason}.`)}
    >
      <InMeeting end={end} otherLabel={otherLabel} />
      <RoomAudio />
    </RoomProvider>
  );
}

function InMeeting({ end, otherLabel }: { end: number; otherLabel: string }) {
  const { state, disconnect } = useRoom();
  const participants = useParticipants();
  const camera = useCamera();
  const microphone = useMicrophone();
  // Messages from the server have no sender.
  const warning = useMessages('timer').messages.some((m) => !m.from);
  const [left, setLeft] = useState(Math.max(0, end - Date.now()));
  const [note, setNote] = useState('');
  const started = useRef(false);

  useEffect(() => {
    const timer = setInterval(() => setLeft(Math.max(0, end - Date.now())), 1000);
    return () => clearInterval(timer);
  }, [end]);

  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch((err: Error) => setNote(`Camera: ${describe(err)}`));
    microphone.start().catch((err: Error) => setNote(`Microphone: ${describe(err)}`));
  }, [state, camera, microphone]);

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Joining...</p>;
  const m = Math.floor(left / 60000);
  const s = Math.floor((left % 60000) / 1000);
  return (
    <section aria-label="Meeting">
      <p className={warning ? 'warn' : 'notice'} id="time-left">
        {warning && <strong id="warning">Two minutes left. </strong>}
        Time left: {m}:{String(s).padStart(2, '0')}
      </p>
      {state === 'reconnecting' && <p role="status">Reconnecting...</p>}
      <div className="tiles">
        {participants.map((p) => (
          <Tile key={p.identity} participant={p} />
        ))}
        {participants.length === 1 && <p className="muted">Waiting for the {otherLabel} to join...</p>}
      </div>
      <p className="controls">
        <button onClick={() => void microphone.setMuted(!microphone.muted)}>{microphone.muted ? 'Unmute' : 'Mute'}</button>
        <button onClick={() => void camera.toggle()}>{camera.enabled ? 'Camera off' : 'Camera on'}</button>
        <button onClick={() => void disconnect()}>Leave</button>
      </p>
      {note && <p role="status">{note}</p>}
    </section>
  );
}

const Tile = memo(function Tile({ participant: p }: { participant: ParticipantState }) {
  return (
    <figure data-identity={p.identity}>
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} mirror={p.isLocal} /> : <div className="off">Camera off</div>}
      <figcaption>
        {p.isLocal ? 'You' : p.name}
        {p.microphone?.muted && ' (muted)'}
      </figcaption>
    </figure>
  );
});
