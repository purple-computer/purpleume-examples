'use client';

import { useEffect, useRef, useState } from 'react';
import type { ParticipantState } from '@purpleume/react';

import { rms, speaking } from '@/lib/levels';

type Meter = { sid: string; source: MediaStreamAudioSourceNode; analyser: AnalyserNode };

/**
 * The identities of everyone talking now. Every unmuted microphone in the
 * channel (yours too) goes through a Web Audio AnalyserNode; the levels are
 * read a few times a second and lib/levels.ts decides.
 */
export function useSpeaking(participants: readonly ParticipantState[]): ReadonlySet<string> {
  const [now, setNow] = useState<ReadonlySet<string>>(new Set());
  const context = useRef<AudioContext | null>(null);
  const meters = useRef(new Map<string, Meter>());

  useEffect(() => {
    const ctx = (context.current ??= new AudioContext());
    void ctx.resume().catch(() => {});
    const wanted = new Map<string, NonNullable<NonNullable<ParticipantState['microphone']>['track']>>();
    for (const p of participants) if (p.microphone?.track && !p.microphone.muted) wanted.set(p.identity, p.microphone.track);
    for (const [identity, meter] of meters.current) {
      if (wanted.get(identity)?.sid !== meter.sid) {
        meter.source.disconnect();
        meters.current.delete(identity);
      }
    }
    for (const [identity, track] of wanted) {
      if (meters.current.has(identity)) continue;
      const source = ctx.createMediaStreamSource(new MediaStream([track.mediaStreamTrack]));
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser); // not to the speakers: RoomAudio plays the sound
      meters.current.set(identity, { sid: track.sid, source, analyser });
    }
  }, [participants]);

  useEffect(() => {
    const lastLoud = new Map<string, number>();
    const samples = new Float32Array(512);
    const timer = setInterval(() => {
      const levels = new Map<string, number>();
      for (const [identity, { analyser }] of meters.current) {
        analyser.getFloatTimeDomainData(samples);
        levels.set(identity, rms(samples));
      }
      const next = speaking(levels, lastLoud, performance.now());
      setNow((prev) => (prev.size === next.size && [...next].every((id) => prev.has(id)) ? prev : next));
    }, 150);
    return () => {
      clearInterval(timer);
      for (const meter of meters.current.values()) meter.source.disconnect();
      meters.current.clear();
      void context.current?.close();
      context.current = null;
    };
  }, []);

  return now;
}
