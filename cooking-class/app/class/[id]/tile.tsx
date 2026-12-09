'use client';

import { useEffect } from 'react';
import { VideoTrack, type ParticipantState } from '@purpleume/react';
import type { RemoteTrackPublication } from '@purpleume/rtc';

// One camera. A large tile asks for the top simulcast layer and a small one
// for the lowest, so two video tracks fit a home connection.
export function Tile({ p, size, label }: { p: ParticipantState | undefined; size: 'large' | 'small'; label: string }) {
  const camera = p?.camera;
  useEffect(() => {
    if (camera && !camera.isLocal) (camera.publication as RemoteTrackPublication).setQuality(size === 'large' ? 'high' : 'low');
  }, [camera, size]);
  return (
    <figure className={`tile ${size}`} data-identity={p?.identity ?? ''}>
      {camera && !camera.muted ? <VideoTrack track={camera} /> : <div className="off">{p ? 'Camera off' : 'Not connected'}</div>}
      <figcaption>{label}</figcaption>
    </figure>
  );
}
