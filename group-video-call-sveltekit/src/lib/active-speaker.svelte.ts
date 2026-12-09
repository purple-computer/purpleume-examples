// The identity of the person speaking. purpleUMe does not compute it: every
// unmuted microphone in the meeting (yours too) goes through a Web Audio
// AnalyserNode, the levels are read a few times a second, and speaker.ts
// decides. Create it while a component initialises: its effects run in the
// browser only and stop with the component.
import { initialSpeakerState, nextSpeaker } from './speaker.ts';
import type { Tile } from './meeting.svelte.ts';

type Meter = { sid: string; source: MediaStreamAudioSourceNode; analyser: AnalyserNode };

export class ActiveSpeaker {
  speaker = $state<string>();

  constructor(participants: () => Tile[]) {
    let context: AudioContext | undefined;
    const meters = new Map<string, Meter>();

    // One meter per unmuted microphone track; a new track replaces the meter.
    $effect(() => {
      const list = participants();
      context ??= new AudioContext();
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
    });

    $effect(() => {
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
        this.speaker = state.speaker;
      }, 150);
      return () => {
        clearInterval(timer);
        for (const meter of meters.values()) meter.source.disconnect();
        meters.clear();
        void context?.close();
      };
    });
  }
}
