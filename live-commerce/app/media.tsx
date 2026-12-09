'use client';

import { useEffect, useRef } from 'react';
import type { Track } from '@purpleume/rtc';

/** A <video> or <audio> element that plays one track while it is on the page. */
export function Media({ track }: { track: Track }) {
  const ref = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    track.attach(element);
    return () => {
      track.detach(element);
    };
  }, [track]);
  return track.kind === 'video' ? <video ref={ref} playsInline muted data-source={track.source} /> : <audio ref={ref} />;
}
