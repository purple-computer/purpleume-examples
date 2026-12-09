import { useParticipants, usePlaybackBlocked, useRoom } from '@purpleume/react';

import { ModerationLog, ModerationLogProvider } from './ModerationLog';
import { VideoTile } from './VideoTile';

// The viewer panel: what another person in the room would see. It receives
// the sender's camera (and the test clip, when one runs) and logs every
// moderation event its room gets.
export function Viewer() {
  const { state } = useRoom();
  const others = useParticipants().filter((p) => !p.isLocal);
  const playback = usePlaybackBlocked();

  if (state !== 'connected' && state !== 'reconnecting') return <p role="status">Connecting...</p>;

  return (
    <ModerationLogProvider>
      {playback.blocked && <button onClick={() => playback.resume()}>Play the clip's sound</button>}
      {others.length === 0 ? (
        <p className="empty">Nobody is sending yet.</p>
      ) : (
        <div className="tiles">
          {others.map((p) => (
            <VideoTile key={p.identity} participant={p} />
          ))}
        </div>
      )}
      <ModerationLog />
    </ModerationLogProvider>
  );
}
