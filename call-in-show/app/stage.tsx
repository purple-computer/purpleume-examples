'use client';

import { memo } from 'react';
import { useParticipants, VideoTrack, type ParticipantState } from '@purpleume/react';

/** The show as everyone sees it: the host large, the caller on air beside. */
export function Stage({ showSelf }: { showSelf: boolean }) {
  const onCamera = useParticipants()
    .filter((p) => (p.isLocal ? showSelf : p.camera !== undefined))
    .sort((a, b) => Number(b.identity === 'host') - Number(a.identity === 'host'));
  if (onCamera.length === 0) return <p className="muted">The show has not started yet.</p>;
  return (
    <div className="tiles">
      {onCamera.map((p) => (
        <Tile key={p.identity} participant={p} />
      ))}
    </div>
  );
}

const Tile = memo(function Tile({ participant: p }: { participant: ParticipantState }) {
  const label = p.identity === 'host' ? 'Host' : (p.name ?? 'Caller');
  return (
    <figure data-identity={p.identity}>
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} /> : <div className="off">Camera off</div>}
      <figcaption>
        {p.isLocal ? `${label} (you)` : label}
        {p.microphone?.muted ? ' (microphone muted)' : ''}
      </figcaption>
    </figure>
  );
});
