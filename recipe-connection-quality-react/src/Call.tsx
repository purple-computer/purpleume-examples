import { memo, useEffect, useRef } from 'react';
import { type ParticipantState, useCamera, useMicrophone, useParticipants, usePlaybackBlocked, useRoom, VideoTrack } from '@purpleume/react';

import { ConnectionPanel } from './ConnectionPanel';
import { PoorLinkToast } from './PoorLinkToast';
import { QualityProvider, useReportedQuality } from './QualityProvider';
import { badgeText } from './quality';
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
    // Collects what the other pages report about their connection.
    <QualityProvider>
      <div className="call">
        <section>
          <p className="controls">
            <button onClick={() => void disconnect()}>Leave</button>
            {camera.enabled ? (
              <button onClick={() => camera.stop().catch(() => {})}>Stop camera</button>
            ) : (
              <button onClick={() => camera.start().catch(() => {})}>Start camera</button>
            )}
            {playback.blocked && <button onClick={() => playback.resume()}>Play sound</button>}
            <span role="status">{state === 'reconnecting' ? 'Reconnecting...' : `In ${session.room} as ${session.name}`}</span>
          </p>
          <PoorLinkToast />
          <div className="tiles">
            {participants.map((p) => (
              <Tile key={p.identity} participant={p} />
            ))}
          </div>
        </section>
        <ConnectionPanel />
      </div>
    </QualityProvider>
  );
}

// Your own tile reads the SDK's measurement; the others read what their page
// reported. A report that did not change keeps the same state, so memo and
// the context leave the other tiles alone.
const Tile = memo(function Tile({ participant: p }: { participant: ParticipantState }) {
  const reported = useReportedQuality(p.identity);
  const quality = p.isLocal ? p.connectionQuality : reported;
  const badge = badgeText(quality);
  return (
    <figure className="tile" data-identity={p.identity}>
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} /> : <div className="off">Camera off</div>}
      <figcaption>
        {p.isLocal ? `${p.name ?? p.identity} (you)` : (p.name ?? p.identity)}
        {badge && <span className={`badge ${quality}`}>{badge}</span>}
      </figcaption>
    </figure>
  );
});
