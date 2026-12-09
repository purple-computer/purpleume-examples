import { memo } from 'react';
import { type ParticipantState, VideoTrack } from '@purpleume/react';

import { moderationView } from './moderation';

// One participant's camera with what moderation says about it. The state is
// in the track (TrackState.moderation and flag); a verdict on one track makes
// only that participant a new object, so memo leaves the other tiles alone.
export const VideoTile = memo(function VideoTile({ participant: p }: { participant: ParticipantState }) {
  const name = p.name ?? p.identity;
  const camera = p.camera;
  const view = moderationView(camera);

  return (
    <figure className="tile" data-identity={p.identity} data-moderation={camera?.moderation ?? 'none'}>
      <div className="frame">
        {/* VideoTrack blurs (blur) or blacks out (block) a flagged video by
            itself, your own preview included. Keep its CSS filter free. */}
        {camera && !camera.muted ? <VideoTrack track={camera} /> : <div className="off">Camera off</div>}
        {view?.kind === 'cover' && (
          <div className="cover" role="note">
            <strong>{name}</strong>
            <span>{view.text}</span>
          </div>
        )}
        {view?.kind === 'caption' && (
          <div className="caption" role="note">
            {view.text}
          </div>
        )}
      </div>
      <figcaption>
        {p.isLocal ? `${name} (you)` : name}
        {view?.kind === 'badge' && <span className={`badge ${camera?.moderation}`}>{view.text}</span>}
      </figcaption>
    </figure>
  );
});
