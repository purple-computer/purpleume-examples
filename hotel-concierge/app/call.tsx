'use client';

// The call, for the guest's phone and the desk.
import { memo, useEffect, useRef, useState } from 'react';
import { PurpleumeError } from '@purpleume/rtc';
import { RoomAudio, useCamera, useMicrophone, useParticipants, usePlaybackBlocked, useRoom, useRoomEvent, VideoTrack, type ParticipantState } from '@purpleume/react';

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

export function Call({ video, otherLabel, onLeave }: { video: boolean; otherLabel: string; onLeave?: () => void }) {
  const { state, disconnect } = useRoom();
  const participants = useParticipants();
  const camera = useCamera();
  const microphone = useMicrophone();
  const playback = usePlaybackBlocked();
  const [note, setNote] = useState('');
  const started = useRef(false);

  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    microphone.start().catch((err: Error) => setNote(`Microphone: ${describe(err)}`));
    // A voice call publishes no camera; its token does not allow one anyway.
    if (video) camera.start().catch((err: Error) => setNote(`Camera: ${describe(err)}`));
  }, [state, video, camera, microphone]);

  useRoomEvent('participantJoined', () => setNote(''));
  useRoomEvent('participantLeft', () => setNote(`${otherLabel} left the call.`));

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Connecting...</p>;
  return (
    <section className="call" aria-label="Call">
      {state === 'reconnecting' && <p role="status">Reconnecting...</p>}
      {playback.blocked && (
        // Phone browsers often keep the sound off until the page is touched.
        <button id="play" className="big" onClick={() => void playback.resume()}>
          Tap to hear {otherLabel.toLowerCase()}
        </button>
      )}
      <div className="tiles">
        {participants.map((p) => (
          <Tile key={p.identity} participant={p} />
        ))}
        {participants.length === 1 && <p className="muted">Waiting for {otherLabel.toLowerCase()}...</p>}
      </div>
      <p className="controls">
        <button onClick={() => void microphone.setMuted(!microphone.muted)}>{microphone.muted ? 'Unmute' : 'Mute'}</button>
        {video && <button onClick={() => void camera.toggle()}>{camera.enabled ? 'Stop camera' : 'Start camera'}</button>}
        {onLeave && (
          <button
            id="leave"
            onClick={() => {
              void disconnect();
              onLeave();
            }}
          >
            Hang up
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
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} mirror={p.isLocal} /> : <div className="off">{p.isLocal ? 'Voice only' : 'Camera off'}</div>}
      <figcaption>
        {p.isLocal ? 'You' : p.name}
        {p.microphone?.muted && ' (muted)'}
      </figcaption>
    </figure>
  );
});
