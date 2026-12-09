'use client';

// The consultation, for the client's and the lawyer's pages: camera,
// microphone, and screen share to go through a draft or show a document.
import { memo, useEffect, useRef, useState } from 'react';
import { PurpleumeError } from '@purpleume/rtc';
import { RoomAudio, useCamera, useMicrophone, useParticipants, useRoom, useRoomEvent, useScreenShare, useTracks, VideoTrack, type ParticipantState } from '@purpleume/react';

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

export function Call({ onLeave, otherLabel }: { onLeave?: () => void; otherLabel: string }) {
  const { state, disconnect } = useRoom();
  const participants = useParticipants();
  const screens = useTracks({ sources: ['screen'] });
  const camera = useCamera();
  const microphone = useMicrophone();
  const screen = useScreenShare();
  const [note, setNote] = useState('');
  const started = useRef(false);

  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch((err: Error) => setNote(`Camera: ${describe(err)}`));
    microphone.start().catch((err: Error) => setNote(`Microphone: ${describe(err)}`));
  }, [state, camera, microphone]);

  useRoomEvent('participantJoined', () => setNote(''));
  useRoomEvent('participantLeft', () => setNote(`${otherLabel} left the call.`));

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Joining...</p>;
  return (
    <section className="call" aria-label="Call">
      {state === 'reconnecting' && <p role="status">Reconnecting...</p>}
      {screens[0] && (
        <figure className="screen" data-source="screen">
          <VideoTrack track={screens[0].track} />
        </figure>
      )}
      <div className="tiles">
        {participants.map((p) => (
          <Tile key={p.identity} participant={p} />
        ))}
        {participants.length === 1 && <p className="muted">Waiting for {otherLabel.toLowerCase()} to join...</p>}
      </div>
      <p className="controls">
        <button onClick={() => void microphone.setMuted(!microphone.muted)}>{microphone.muted ? 'Unmute' : 'Mute'}</button>
        <button onClick={() => void camera.toggle()}>{camera.enabled ? 'Stop camera' : 'Start camera'}</button>
        <button id="share" onClick={() => void screen.toggle().catch((err: Error) => setNote(describe(err)))}>
          {screen.enabled ? 'Stop sharing' : 'Share screen'}
        </button>
        {onLeave && (
          <button
            id="leave"
            onClick={() => {
              void disconnect();
              onLeave();
            }}
          >
            Leave
          </button>
        )}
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
