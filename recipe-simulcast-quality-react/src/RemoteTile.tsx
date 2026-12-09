import { memo, useEffect, useState } from 'react';
import { type ParticipantState, VideoTrack } from '@purpleume/react';
import type { RemoteTrackPublication, VideoQuality } from '@purpleume/rtc';

import { capLayer, heightName, layersText, QUALITIES, receivedRid, sizeText } from './quality';

// purpleume:excerpt start
// setQuality caps the layer the server forwards to this viewer only. What
// actually arrives (the video element's resize event) can be less: the
// server also follows this viewer's downlink.
export function useLayerChoice(publication: RemoteTrackPublication | undefined) {
  const [quality, setQualityState] = useState<VideoQuality>(publication?.quality ?? 'auto');
  const [size, setSize] = useState({ width: 0, height: 0 });

  function choose(q: VideoQuality) {
    // Takes effect at the next keyframe, without renegotiation, and is kept
    // across unsubscribe, subscribe and reconnects.
    publication?.setQuality(q);
    setQualityState(q);
  }

  // A new publication (the publisher came back as a new session) starts at
  // auto: give it the viewer's choice again.
  useEffect(() => {
    if (publication && publication.quality !== quality) publication.setQuality(quality);
  }, [publication]);

  const onSize = (e: { currentTarget: HTMLVideoElement }) =>
    setSize({ width: e.currentTarget.videoWidth, height: e.currentTarget.videoHeight });
  return { quality, choose, size, onSize };
}
// purpleume:excerpt end

/** One remote camera with its own quality menu and what arrives. */
export const RemoteTile = memo(function RemoteTile({ participant: p }: { participant: ParticipantState }) {
  const camera = p.camera;
  const publication = camera?.publication as RemoteTrackPublication | undefined;
  const { quality, choose, size, onSize } = useLayerChoice(publication);
  const layers = camera?.publication.layers;
  const cap = capLayer(quality, layers);
  const rid = receivedRid(size.height, layers);

  return (
    <figure className="tile" data-identity={p.identity} data-local="false">
      {camera && !camera.muted ? <VideoTrack track={camera} onResize={onSize} onLoadedMetadata={onSize} /> : <div className="off">Camera off</div>}
      {camera?.paused && <div className="paused">Paused: the connection cannot carry this video</div>}
      <figcaption>
        <strong>{p.name ?? p.identity}</strong>
        <label>
          Quality{' '}
          <select value={quality} onChange={(e) => choose(e.target.value as VideoQuality)} disabled={!publication}>
            {QUALITIES.map((q) => (
              <option key={q.value} value={q.value}>
                {q.label}
              </option>
            ))}
          </select>
        </label>
        <span className="numbers" data-received={sizeText(size.width, size.height)}>
          receiving {sizeText(size.width, size.height)} ({heightName(size.height)}
          {rid ? `, layer ${rid}` : ''}){cap ? ` - cap: layer ${cap.rid}` : ''}
        </span>
        <small>{layersText(layers)}</small>
      </figcaption>
    </figure>
  );
});
