import { useEffect, useRef } from 'react';
import { useCamera, useMicrophone, useModeration, useParticipants, usePlaybackBlocked, useRoom } from '@purpleume/react';

import { ModerationLog, ModerationLogProvider } from './ModerationLog';
import type { Session } from './session';
import { VideoTile } from './VideoTile';

export function Call({ session }: { session: Session }) {
  const { state, disconnect } = useRoom();
  const participants = useParticipants();
  const camera = useCamera();
  const microphone = useMicrophone();
  const playback = usePlaybackBlocked();
  const moderation = useModeration();

  // Publish the camera and the microphone once, when the room is joined.
  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch(() => {});
    microphone.start().catch(() => {});
  }, [state, camera, microphone]);

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Connecting...</p>;

  // Your own camera was flagged: say so at the top, not only on your tile.
  const mine = camera.track;
  const ownFlag = mine?.moderation === 'flagged' ? mine.flag : undefined;

  return (
    <ModerationLogProvider>
      {mine?.moderation === 'flagged' && (
        <div className="banner" role="alert">
          Your camera was flagged by moderation{ownFlag ? ` (${ownFlag.category})` : ''}.{' '}
          {ownFlag?.action === 'blur' && 'Others see it blurred.'}
          {ownFlag?.action === 'block' && 'Others do not see it.'}
        </div>
      )}
      <p className="controls">
        <button onClick={() => void disconnect()}>Leave</button>
        {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
        <span role="status">
          {state === 'reconnecting' ? 'Reconnecting...' : `In ${session.room} as ${session.name}`}
          {' - '}
          <span data-testid="moderation-status">
            {moderation.status && !moderation.status.available
              ? 'Moderation unavailable'
              : moderation.videoModerated
                ? 'Your video is checked by moderation'
                : `Your video is not checked by moderation${moderation.unmoderatedReason ? ` (${moderation.unmoderatedReason})` : ''}`}
          </span>
        </span>
      </p>
      <div className="call">
        <div className="tiles">
          {participants.map((p) => (
            <VideoTile key={p.identity} participant={p} />
          ))}
        </div>
        <ModerationLog />
      </div>
    </ModerationLogProvider>
  );
}
