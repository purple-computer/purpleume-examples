import { memo, useEffect, useRef, useState } from 'react';
import { type ParticipantState, useCamera, useMicrophone, useParticipants, usePlaybackBlocked, useRoom, VideoTrack } from '@purpleume/react';

import { describe } from './describe';
import { HandPanel } from './HandPanel';
import type { Session } from './session';
import { useHands } from './useHands';

export function Call({ session }: { session: Session }) {
  const { state, disconnect } = useRoom();
  const participants = useParticipants();
  const camera = useCamera();
  const microphone = useMicrophone();
  const playback = usePlaybackBlocked();
  const hands = useHands();
  const [error, setError] = useState('');

  // Publish the camera and the microphone once, when the room is joined.
  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch(() => {});
    microphone.start().catch(() => {});
  }, [state, camera, microphone]);

  if (state === 'idle' || state === 'connecting') return <p role="status">Connecting...</p>;

  // A badge with the place in the queue for each raised hand.
  const place = new Map(hands.hands.map((h, i) => [h.identity, i + 1]));

  return (
    <div className="call">
      <section>
        <p className="controls">
          <button onClick={() => void disconnect()}>Leave</button>
          <button
            className={hands.raised ? 'raised' : undefined}
            disabled={!hands.canSend}
            aria-pressed={hands.raised}
            onClick={() => {
              setError('');
              hands.toggle().catch((err: Error) => setError(`Not sent: ${describe(err)}`));
            }}
          >
            {hands.raised ? 'Lower hand' : 'Raise hand'}
          </button>
          {!camera.enabled && (
            <button disabled={camera.pending} onClick={() => camera.start().catch(() => {})}>
              Start camera
            </button>
          )}
          {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
          <span role="status">
            {state === 'reconnecting' ? 'Reconnecting...' : `In ${session.room} as ${session.name}${hands.host ? ' (host)' : ''}`}
          </span>
        </p>
        {error && <p role="alert">{error}</p>}
        {camera.error && <p role="alert">Camera: {describe(camera.error)}</p>}
        <div className="tiles">
          {participants.map((p) => (
            <Tile key={p.identity} participant={p} place={place.get(p.identity)} />
          ))}
        </div>
      </section>
      <HandPanel hands={hands} />
    </div>
  );
}

const Tile = memo(function Tile({ participant: p, place }: { participant: ParticipantState; place: number | undefined }) {
  return (
    <figure className="tile" data-identity={p.identity}>
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} /> : <div className="off">Camera off</div>}
      <figcaption>
        {p.isLocal ? `${p.name ?? p.identity} (you)` : (p.name ?? p.identity)}
        {place !== undefined && <span className="badge">Hand raised #{place}</span>}
      </figcaption>
    </figure>
  );
});
