'use client';

import { memo, useEffect, useRef } from 'react';
import { RoomAudio, RoomProvider, useCamera, useMicrophone, useParticipants, useRoom, VideoTrack, type ParticipantState } from '@purpleume/react';

/** The call, for the host and the guests. `publish` is false for a watch-only link. */
export function Call({ getToken, publish, onEnded }: { getToken: () => Promise<string>; publish: boolean; onEnded: (text: string) => void }) {
  return (
    <RoomProvider
      getToken={getToken}
      onError={(err) => onEnded(err.message)}
      onDisconnected={(reason) =>
        onEnded(reason === 'kicked' ? 'You were removed from the call.' : reason === 'client_initiated' ? 'You left the call.' : `The call ended: ${reason}.`)
      }
    >
      <Room publish={publish} />
      <RoomAudio />
    </RoomProvider>
  );
}

function Room({ publish }: { publish: boolean }) {
  const { state, disconnect } = useRoom();
  const participants = useParticipants();
  const camera = useCamera();
  const microphone = useMicrophone();
  const started = useRef(false);
  useEffect(() => {
    if (!publish || state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch(() => {});
    microphone.start().catch(() => {});
  }, [publish, state, camera, microphone]);

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Connecting...</p>;
  return (
    <>
      <p className="controls">
        <button onClick={() => void disconnect()}>Leave</button>
        <span role="status">{state === 'reconnecting' ? 'Reconnecting...' : publish ? 'In the call' : 'Watching'}</span>
      </p>
      <div className="tiles">
        {participants
          .filter((p) => !p.isLocal || publish)
          .map((p) => (
            <Tile key={p.identity} participant={p} />
          ))}
      </div>
    </>
  );
}

const Tile = memo(function Tile({ participant: p }: { participant: ParticipantState }) {
  return (
    <figure data-identity={p.identity}>
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} /> : <div className="off">Camera off</div>}
      <figcaption>{p.isLocal ? `${p.name ?? p.identity} (you)` : (p.name ?? p.identity)}</figcaption>
    </figure>
  );
});
