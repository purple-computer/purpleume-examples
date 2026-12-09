import { memo, useEffect, useRef, useState } from 'react';
import { type ParticipantState, useCamera, useMicrophone, useParticipants, usePlaybackBlocked, useRoom, VideoTrack } from '@purpleume/react';

import { describe } from './describe';
import { FloatLayer, ReactionBar } from './ReactionBar';
import type { Session } from './session';
import { useReactions } from './useReactions';

export function Call({ session }: { session: Session }) {
  const { state, disconnect } = useRoom();
  const participants = useParticipants();
  const camera = useCamera();
  const microphone = useMicrophone();
  const playback = usePlaybackBlocked();
  const reactions = useReactions();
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

  return (
    <section>
      <p className="controls">
        <button onClick={() => void disconnect()}>Leave</button>
        {!camera.enabled && (
          <button disabled={camera.pending} onClick={() => camera.start().catch(() => {})}>
            Start camera
          </button>
        )}
        {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
        <span role="status">{state === 'reconnecting' ? 'Reconnecting...' : `In ${session.room} as ${session.name}`}</span>
      </p>
      <ReactionBar reactions={reactions} onError={(err) => setError(`Not sent: ${describe(err)}`)} />
      {error && <p role="alert">{error}</p>}
      {camera.error && <p role="alert">Camera: {describe(camera.error)}</p>}
      <div className="tiles">
        {participants.map((p) => (
          <figure className="tile" key={p.identity} data-identity={p.identity}>
            <Video participant={p} />
            <FloatLayer items={reactions.floating.filter((f) => f.identity === p.identity)} done={reactions.done} />
          </figure>
        ))}
      </div>
    </section>
  );
}

// memo: a new reaction changes the float layer, not the participant, so the
// video element is left alone.
const Video = memo(function Video({ participant: p }: { participant: ParticipantState }) {
  return (
    <>
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} /> : <div className="off">Camera off</div>}
      <figcaption>{p.isLocal ? `${p.name ?? p.identity} (you)` : (p.name ?? p.identity)}</figcaption>
    </>
  );
});
