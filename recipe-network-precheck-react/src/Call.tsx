import { memo, useEffect, useRef } from 'react';
import { type ParticipantState, useCamera, useMicrophone, useParticipants, usePlaybackBlocked, useRoom, VideoTrack } from '@purpleume/react';

import { describe } from './describe';
import type { Devices } from './Precheck';
import type { Session } from './session';

export function Call({ session, devices }: { session: Session; devices: Devices }) {
  const { state, disconnect } = useRoom();
  const participants = useParticipants();
  // The devices picked in the check; undefined means the browser's default.
  const camera = useCamera({ deviceId: devices.cameraId });
  const microphone = useMicrophone({ deviceId: devices.microphoneId });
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
    <section>
      <p className="controls">
        <button onClick={() => void disconnect()}>Leave</button>
        <button disabled={camera.pending} onClick={() => camera.toggle().catch(() => {})}>
          {camera.enabled ? 'Stop camera' : 'Start camera'}
        </button>
        <button disabled={microphone.pending} onClick={() => microphone.toggle().catch(() => {})}>
          {microphone.enabled ? 'Mute' : 'Unmute'}
        </button>
        {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
        <span role="status">{state === 'reconnecting' ? 'Reconnecting...' : `In ${session.room} as ${session.name}`}</span>
      </p>
      {camera.error && <p role="alert">Camera: {describe(camera.error)}</p>}
      {microphone.error && <p role="alert">Microphone: {describe(microphone.error)}</p>}
      <div className="tiles">
        {participants.map((p) => (
          <Tile key={p.identity} participant={p} />
        ))}
      </div>
    </section>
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
