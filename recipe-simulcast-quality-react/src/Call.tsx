import { useEffect, useRef, useState } from 'react';
import { useCamera, useMicrophone, useParticipants, usePlaybackBlocked, useRoom, VideoTrack } from '@purpleume/react';

import { layersText } from './quality';
import { RemoteTile } from './RemoteTile';
import type { Session } from './session';

export function Call({ session }: { session: Session }) {
  const { room, state, disconnect } = useRoom();
  const participants = useParticipants();
  const camera = useCamera();
  const microphone = useMicrophone();
  const playback = usePlaybackBlocked();
  const [adaptive, setAdaptive] = useState(false);
  const [small, setSmall] = useState(false);

  // Publish once, when the room is joined. A 1280x720 capture is sent as
  // three layers (quarter, half and full size); simulcast is on by default.
  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start({ width: 1280, height: 720 }).catch(() => {});
    microphone.start().catch(() => {});
  }, [state, camera, microphone]);

  // Adaptive stream: the SDK watches the video elements and asks for `low`
  // while a tile is small or scrolled away, `medium` while it is medium-sized.
  // A quality picked in a menu stays the upper bound.
  useEffect(() => {
    if (!room || !adaptive) return;
    return room.autoPrioritizeVisible();
  }, [room, adaptive]);

  if (state === 'idle' || state === 'connecting') return <p role="status">Connecting...</p>;

  const me = participants.find((p) => p.isLocal);
  return (
    <section>
      <p className="controls">
        <button onClick={() => void disconnect()}>Leave</button>
        <label className="check">
          <input type="checkbox" checked={adaptive} onChange={(e) => setAdaptive(e.target.checked)} /> Adaptive stream
        </label>
        <label className="check">
          <input type="checkbox" checked={small} onChange={(e) => setSmall(e.target.checked)} /> Small tiles
        </label>
        {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
        <span role="status">
          {state === 'reconnecting' ? 'Reconnecting...' : `In ${session.room} as ${session.name}, room class ${session.maxResolution}`}
        </span>
      </p>
      <div className={small ? 'tiles small' : 'tiles'}>
        {me && (
          <figure className="tile" data-identity={me.identity} data-local="true">
            {me.camera && !me.camera.muted ? <VideoTrack track={me.camera} /> : <div className="off">Camera off</div>}
            <figcaption>
              <strong>{me.name ?? me.identity} (you)</strong>
              <small>You send {layersText(me.camera?.publication.layers)}</small>
            </figcaption>
          </figure>
        )}
        {participants
          .filter((p) => !p.isLocal)
          .map((p) => (
            <RemoteTile key={p.identity} participant={p} />
          ))}
      </div>
    </section>
  );
}
