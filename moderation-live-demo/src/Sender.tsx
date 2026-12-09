import { useEffect, useRef, useState } from 'react';
import { useCamera, useModeration, useParticipants, useRoom } from '@purpleume/react';

import { describe } from './describe';
import { VideoTile } from './VideoTile';

// The sender panel: your camera, sent into the demo room with moderation on
// (the token's moderation claim). No microphone, so the two panels of one
// page do not feed back.
export function Sender() {
  const { state } = useRoom();
  const camera = useCamera();
  const moderation = useModeration();
  const me = useParticipants().find((p) => p.isLocal);
  const [problem, setProblem] = useState('');

  const started = useRef(false);
  useEffect(() => {
    if (state !== 'connected' || started.current) return;
    started.current = true;
    camera.start().catch((err: Error) => setProblem(describe(err)));
  }, [state, camera]);

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Connecting...</p>;

  return (
    <>
      <p className="controls">
        <button onClick={() => void camera.toggle().catch((err: Error) => setProblem(describe(err)))} disabled={camera.pending}>
          {camera.enabled ? 'Stop camera' : 'Start camera'}
        </button>
        <span role="status" id="sender-status">
          {state === 'reconnecting'
            ? 'Reconnecting...'
            : moderation.status && !moderation.status.available
              ? 'Moderation unavailable'
              : moderation.videoModerated
                ? 'Your camera is checked by moderation'
                : `Your camera is not checked by moderation${moderation.unmoderatedReason ? ` (${moderation.unmoderatedReason})` : ''}`}
        </span>
      </p>
      {problem && (
        <p className="banner" role="alert">
          {problem}
        </p>
      )}
      {me && <VideoTile participant={me} />}
    </>
  );
}
