import { useEffect, useRef } from 'react';
import { useCamera, useMicrophone, usePlaybackBlocked, useRoom } from '@purpleume/react';

import { describe } from './describe';
import { Grid } from './Grid';
import { perPageFrom } from './layout';
import type { Session } from './session';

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

  if (state === 'idle' || state === 'connecting') return <p role="status">Connecting...</p>;

  return (
    <section className="call">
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
      {/* 9 tiles a page, or ?per=1 to 25 in the address. */}
      <Grid perPage={perPageFrom(location.search)} />
    </section>
  );
}
