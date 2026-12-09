'use client';

import { useEffect, useRef, useState } from 'react';
import type { ParticipantState } from '@purpleume/react';

import { initialSpeakerState, nextSpeaker } from '@/lib/speaker';

type Meter = { sid: string; source: MediaStreamAudioSourceNode; analyser: AnalyserNode };

/**
 * The identity of the person speaking, or undefined. Every microphone in the
 * meeting (yours too) goes through a Web Audio AnalyserNode; the levels are
 * read a few times a second and lib/speaker.ts decides.
 */
export function useActiveSpeaker(participants: readonly ParticipantState[]): string | undefined {
  const [speaker, setSpeaker] = useState<string>();
  const context = useRef<AudioContext | null>(null);
  const meters = useRef(new Map<string, Meter>());

  // One meter per unmuted microphone track; a new track replaces the meter.
  useEffect(() => {
    const ctx = (context.current ??= new AudioContext());
    void ctx.resume().catch(() => {});
    const wanted = new Map<string, NonNullable<ParticipantState['microphone']>['track']>();
    for (const p of participants) {
      if (p.microphone?.track && !p.microphone.muted) wanted.set(p.identity, p.microphone.track);
    }
    for (const [identity, meter] of meters.current) {
      if (wanted.get(identity)?.sid !== meter.sid) {
        meter.source.disconnect();
        meters.current.delete(identity);
      }
    }
    for (const [identity, track] of wanted) {
      if (!track || meters.current.has(identity)) continue;
      const source = ctx.createMediaStreamSource(new MediaStream([track.mediaStreamTrack]));
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser); // not to the speakers: RoomAudio plays the sound
      meters.current.set(identity, { sid: track.sid, source, analyser });
    }
  }, [participants]);

  useEffect(() => {
    let state = initialSpeakerState;
    const samples = new Float32Array(512);
    const timer = setInterval(() => {
      const raw: Record<string, number> = {};
      for (const [identity, { analyser }] of meters.current) {
        analyser.getFloatTimeDomainData(samples);
        let sum = 0;
        for (const s of samples) sum += s * s;
        raw[identity] = Math.sqrt(sum / samples.length);
      }
      state = nextSpeaker(state, raw, performance.now());
      setSpeaker(state.speaker);
    }, 150);
    return () => {
      clearInterval(timer);
      for (const meter of meters.current.values()) meter.source.disconnect();
      meters.current.clear();
      void context.current?.close();
      context.current = null;
    };
  }, []);

  return speaker;
}
