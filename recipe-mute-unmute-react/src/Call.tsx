import { useCallback, useEffect, useRef, useState } from 'react';
import { useCamera, useMicrophone, useParticipants, usePlaybackBlocked, useRoom } from '@purpleume/react';

import { ControlBar } from './ControlBar';
import { hostMute, type Session } from './session';
import { Tile, type Source } from './Tile';

export function Call({ session }: { session: Session }) {
  const { state, disconnect } = useRoom();
  const participants = useParticipants();
  const camera = useCamera();
  const microphone = useMicrophone();
  const playback = usePlaybackBlocked();
  const [held, setHeld] = useState<Record<string, Source[]>>({});
  const [notice, setNotice] = useState('');

  // Publish the camera and the microphone once, when the room is joined.
  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch(() => {}); // the error is also in camera.error
    microphone.start().catch(() => {});
  }, [state, camera, microphone]);

  // The host's menu calls /api/mute; the server checks the seat, not this page.
  const onHostMute = useCallback(
    (identity: string, source: Source, muted: boolean) => {
      hostMute(session, identity, source, muted)
        .then(() =>
          setHeld((h) => {
            const rest = (h[identity] ?? []).filter((s) => s !== source);
            return { ...h, [identity]: muted ? [...rest, source] : rest };
          }),
        )
        .catch((err: Error) => setNotice(`Mute failed: ${err.message}`));
    },
    [session],
  );

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Connecting...</p>;

  return (
    <>
      <ControlBar onLeave={() => void disconnect()} />
      {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
      <p role="status">
        {state === 'reconnecting' ? 'Reconnecting...' : `In ${session.room} as ${session.name}`}
        {session.role === 'host' && ' (host)'}
        {notice && ` - ${notice}`}
      </p>
      <div className="tiles">
        {participants.map((p) => (
          <Tile
            key={p.identity}
            participant={p}
            hostMenu={session.role === 'host'}
            heldByHost={held[p.identity]}
            onHostMute={onHostMute}
          />
        ))}
      </div>
    </>
  );
}
