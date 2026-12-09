// The identity of the person speaking. purpleUMe does not compute it: every
// unmuted microphone in the meeting (yours too) goes through a Web Audio
// AnalyserNode, the levels are read a few times a second, and
// app/utils/speaker.ts decides. Browser only, like useMeeting.
import { onBeforeUnmount, ref, watch, type Ref } from 'vue';

import type { Tile } from './useMeeting';

type Meter = { sid: string; source: MediaStreamAudioSourceNode; analyser: AnalyserNode };

export function useActiveSpeaker(participants: Ref<Tile[]>): Ref<string | undefined> {
  const speaker = ref<string>();
  const context = new AudioContext();
  const meters = new Map<string, Meter>();

  // One meter per unmuted microphone track; a new track replaces the meter.
  watch(
    participants,
    (list) => {
      void context.resume().catch(() => {});
      const wanted = new Map(list.filter((p) => p.microphone).map((p) => [p.identity, p.microphone!]));
      for (const [identity, meter] of meters) {
        if (wanted.get(identity)?.sid !== meter.sid) {
          meter.source.disconnect();
          meters.delete(identity);
        }
      }
      for (const [identity, track] of wanted) {
        if (meters.has(identity)) continue;
        const source = context.createMediaStreamSource(new MediaStream([track.mediaStreamTrack]));
        const analyser = context.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser); // not to the speakers: the tiles' <audio> play the sound
        meters.set(identity, { sid: track.sid, source, analyser });
      }
    },
    { immediate: true },
  );

  let state = initialSpeakerState;
  const samples = new Float32Array(512);
  const timer = setInterval(() => {
    const raw: Record<string, number> = {};
    for (const [identity, { analyser }] of meters) {
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const s of samples) sum += s * s;
      raw[identity] = Math.sqrt(sum / samples.length);
    }
    state = nextSpeaker(state, raw, performance.now());
    speaker.value = state.speaker;
  }, 150);

  onBeforeUnmount(() => {
    clearInterval(timer);
    for (const meter of meters.values()) meter.source.disconnect();
    meters.clear();
    void context.close();
  });

  return speaker;
}
