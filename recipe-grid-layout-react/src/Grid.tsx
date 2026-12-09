import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { type ParticipantState, type TrackState, useParticipants, useTracks, VideoTrack } from '@purpleume/react';
import type { RemoteTrackPublication } from '@purpleume/rtc';

import { initials, pageOf } from './layout';
import { useGridLayout } from './useGridLayout';

/** One tile per participant, sized to fill the box, a page at a time; screen shares above. */
export function Grid({ perPage }: { perPage: number }) {
  // purpleume:excerpt start
  // Everyone gets a tile, camera or not; you first, then in the order they came.
  const participants = useParticipants();
  const screens = useTracks({ sources: ['screen'] });
  const [page, setPage] = useState(0);
  const shown = useMemo(() => pageOf(participants, page, perPage), [participants, page, perPage]);
  const box = useRef<HTMLDivElement>(null);
  const grid = useGridLayout(box, shown.items.length);

  // Receive the cameras of this page only. Off-page cameras are unsubscribed,
  // so their video is not downloaded at all; their microphones still play.
  useEffect(() => {
    const onPage = new Set(shown.items.map((p) => p.identity));
    for (const p of participants) {
      if (p.isLocal || !p.camera) continue;
      const pub = p.camera.publication as RemoteTrackPublication;
      if (onPage.has(p.identity) && !p.camera.subscribed) pub.subscribe().catch(() => {});
      if (!onPage.has(p.identity) && p.camera.subscribed) pub.unsubscribe().catch(() => {});
    }
  }, [participants, shown.items]);
  // purpleume:excerpt end

  return (
    <>
      {screens.map(({ participant, track }) => (
        <figure key={track.sid} className="screen">
          <VideoTrack track={track} />
          <figcaption>{participant.name ?? participant.identity} is sharing</figcaption>
        </figure>
      ))}
      <div className="grid-box" ref={box}>
        <div
          className="grid"
          style={{
            gridTemplateColumns: `repeat(${grid.columns}, ${grid.tileWidth}px)`,
            gridAutoRows: `${grid.tileHeight}px`,
          }}
        >
          {shown.items.map((p) => (
            <Tile key={p.identity} participant={p} />
          ))}
        </div>
      </div>
      {shown.pages > 1 && (
        <nav className="pager" aria-label="Pages">
          <button onClick={() => setPage(shown.page - 1)} disabled={shown.page === 0}>
            Previous
          </button>
          <span>
            Page {shown.page + 1} of {shown.pages}
          </span>
          <button onClick={() => setPage(shown.page + 1)} disabled={shown.page === shown.pages - 1}>
            Next
          </button>
        </nav>
      )}
    </>
  );
}

/** Video while there is a picture to show; the initials otherwise. */
export function showsVideo(camera: TrackState | undefined): camera is TrackState {
  return !!camera && !camera.muted && !camera.paused && !!camera.track;
}

// memo: a participant who did not change keeps the same object, so their tile
// is not drawn again and the video element stays attached.
const Tile = memo(function Tile({ participant: p }: { participant: ParticipantState }) {
  const name = p.name ?? p.identity;
  return (
    <figure className="tile" data-identity={p.identity}>
      {showsVideo(p.camera) ? (
        <VideoTrack track={p.camera} />
      ) : (
        <div className="placeholder" aria-hidden="true">
          {initials(p.name)}
        </div>
      )}
      <figcaption>
        {p.isLocal ? `${name} (you)` : name}
        {p.microphone?.muted && <span className="badge">muted</span>}
        {p.camera?.paused && <span className="badge">video paused</span>}
      </figcaption>
    </figure>
  );
});
