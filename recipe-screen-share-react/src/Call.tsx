import { useEffect, useRef } from 'react';
import { useCamera, useMicrophone, usePlaybackBlocked, useRoom } from '@purpleume/react';

import type { Session } from './session';
import { ShareButton } from './ShareButton';
import { Stage } from './Stage';

export function Call({ session }: { session: Session }) {
  const { state, disconnect } = useRoom();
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

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Connecting...</p>;

  return (
    <>
      <p className="controls">
        <ShareButton identity={session.identity} />
        <button onClick={() => void disconnect()}>Leave</button>
        {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
        <span role="status">{state === 'reconnecting' ? 'Reconnecting...' : `In ${session.room} as ${session.name}`}</span>
      </p>
      <Stage />
    </>
  );
}
