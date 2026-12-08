import { memo } from 'react';
import { type ParticipantState, useParticipants, useTracks, VideoTrack } from '@purpleume/react';

import { presenterOf } from './presenter';

// The shared screen large, the cameras beside it. Without a share, a grid.
export function Stage() {
  const participants = useParticipants();
  const presenter = presenterOf(useTracks({ sources: ['screen'] }));

  if (!presenter) {
    return (
      <div className="tiles">
        {participants.map((p) => (
          <Tile key={p.identity} participant={p} />
        ))}
      </div>
    );
  }
  const who = presenter.participant.name ?? presenter.participant.identity;
  return (
    <div className="stage">
      <figure className="screen" data-presenter={presenter.participant.identity}>
        {presenter.participant.isLocal ? (
          // Your own screen inside your own screen would repeat forever.
          <div className="off">You are sharing your screen</div>
        ) : (
          <VideoTrack track={presenter.track} />
        )}
        <figcaption>{presenter.participant.isLocal ? 'Your screen' : `${who}'s screen`}</figcaption>
      </figure>
      <div className="strip">
        {participants.map((p) => (
          <Tile key={p.identity} participant={p} />
        ))}
      </div>
    </div>
  );
}

const Tile = memo(function Tile({ participant: p }: { participant: ParticipantState }) {
  return (
    <figure className="tile" data-identity={p.identity}>
      {p.camera && !p.camera.muted ? <VideoTrack track={p.camera} /> : <div className="off">Camera off</div>}
      <figcaption>{p.isLocal ? `${p.name ?? p.identity} (you)` : (p.name ?? p.identity)}</figcaption>
    </figure>
  );
});
