import { useEffect, useState } from 'react';

import { createDetector, rms } from './speaking';

/** How often the level is read. */
export const TICK_MS = 50;

/**
 * Whether your own microphone hears a voice. It meters a clone of the track,
 * so `setMuted` (which silences what is sent) does not hide your voice from
 * the meter: the hook reports `false` while muted and `heard` says whether
 * you are talking into a muted microphone.
 */
export function useSpeaking(track: MediaStreamTrack | undefined, muted: boolean): { speaking: boolean; heard: boolean } {
  const [heard, setHeard] = useState(false);
  useEffect(() => {
    if (!track || track.readyState === 'ended' || typeof AudioContext === 'undefined') return;
    const clone = track.clone();
    const ctx = new AudioContext();
    void ctx.resume().catch(() => {});
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    ctx.createMediaStreamSource(new MediaStream([clone])).connect(analyser);
    const buf = new Float32Array(analyser.fftSize);
    const detector = createDetector();
    const t = setInterval(() => {
      analyser.getFloatTimeDomainData(buf);
      // setState with the same value does not re-render.
      setHeard(detector.update(rms(buf), performance.now()));
    }, TICK_MS);
    return () => {
      clearInterval(t);
      clone.stop();
      void ctx.close();
      setHeard(false);
    };
  }, [track]);
  return { speaking: heard && !muted, heard };
}
