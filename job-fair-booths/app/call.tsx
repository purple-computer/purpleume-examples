'use client';

// The one-to-one talk, for the candidate's page and the recruiter's console.
import { memo, useEffect, useRef, useState } from 'react';
import { PurpleumeError } from '@purpleume/rtc';
import { RoomAudio, useCamera, useMicrophone, useParticipants, useRoom, useRoomEvent, VideoTrack, type ParticipantState } from '@purpleume/react';

export function describe(err: Error): string {
  return err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err.message;
}

/** Fetches a token from `path`; the SDK calls it again when it reconnects. */
export function tokenFrom(path: string): () => Promise<string> {
  return async () => {
    const res = await fetch(path, { method: 'POST' });
    const answer = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(answer.error ?? `The server answered ${res.status}.`);
    return answer.token as string;
  };
}

/** Minutes and seconds left until `endsAt`, counted on this computer. */
export function useTimeLeft(endsAt: number): string {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const s = Math.max(0, Math.round((endsAt - now) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function Call({ otherLabel, endsAt, onOtherLeft }: { otherLabel: string; endsAt: number; onOtherLeft?: () => void }) {
  const { state } = useRoom();
  const participants = useParticipants();
  const camera = useCamera();
  const microphone = useMicrophone();
  const left = useTimeLeft(endsAt);
  const [note, setNote] = useState('');
  const started = useRef(false);

  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch((err: Error) => setNote(`Camera: ${describe(err)}`));
    microphone.start().catch((err: Error) => setNote(`Microphone: ${describe(err)}`));
  }, [state, camera, microphone]);

  useRoomEvent('participantJoined', () => setNote(''));
  useRoomEvent('participantLeft', () => {
    setNote(`${otherLabel} left the talk.`);
    onOtherLeft?.();
  });

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Joining...</p>;
  return (
    <section className="call" aria-label="Talk">
      {state === 'reconnecting' && <p role="status">Reconnecting...</p>}
      <p id="time-left" className={left === '0:00' ? 'over' : 'muted'}>
        Time left: {left}
      </p>
      <div className="tiles">
        {participants.map((p) => (
          <Tile key={p.identity} participant={p} />
        ))}
        {participants.length === 1 && <p className="muted">Waiting for {otherLabel.toLowerCase()} to join...</p>}
      </div>
      <p className="controls">
        <button onClick={() => void microphone.setMuted(!microphone.muted)}>{microphone.muted ? 'Unmute' : 'Mute'}</button>
        <button onClick={() => void camera.toggle()}>{camera.enabled ? 'Stop camera' : 'Start camera'}</button>
      </p>
      {note && <p role="status">{note}</p>}
      <RoomAudio />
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
