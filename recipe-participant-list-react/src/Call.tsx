import { memo, useEffect, useRef } from 'react';
import { type ParticipantState, useCamera, useMicrophone, useParticipants, usePlaybackBlocked, useRoom, VideoTrack } from '@purpleume/react';

import { describe } from './describe';
import { ParticipantList } from './ParticipantList';
import type { Session } from './session';

export function Call({ session }: { session: Session }) {
  const { state, disconnect } = useRoom();
  const participants = useParticipants();
  const camera = useCamera();
  const microphone = useMicrophone();
  const playback = usePlaybackBlocked();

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
    <div className="call">
      <section>
        <p className="controls">
          <button onClick={() => void disconnect()}>Leave</button>
          {/* setMuted keeps the track published: the others see "muted", not "off". */}
          <button disabled={!microphone.track || microphone.pending} onClick={() => microphone.setMuted(!microphone.muted).catch(() => {})}>
            {microphone.muted ? 'Unmute' : 'Mute'}
          </button>
          <button disabled={camera.pending} onClick={() => camera.toggle().catch(() => {})}>
            {camera.enabled ? 'Stop camera' : 'Start camera'}
          </button>
          {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
          <span role="status">{state === 'reconnecting' ? 'Reconnecting...' : `In ${session.room} as ${session.name}`}</span>
        </p>
        {camera.error && <p role="alert">Camera: {describe(camera.error)}</p>}
        <div className="tiles">
          {participants.map((p) => (
            <Tile key={p.identity} participant={p} />
          ))}
        </div>
      </section>
      <ParticipantList />
    </div>
  );
}

const Tile = memo(function Tile({ participant: p }: { participant: ParticipantState }) {
  return (
    <figure className="tile" data-identity={p.identity}>
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} /> : <div className="off">Camera off</div>}
      <figcaption>{p.isLocal ? `${p.name ?? p.identity} (you)` : (p.name ?? p.identity)}</figcaption>
    </figure>
  );
});
