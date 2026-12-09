// Measures the level of every microphone in the meeting (yours too) with a
// Web Audio AnalyserNode, a few times a second, and lets speaker.ts decide who
// is speaking. purpleUMe does not compute the active speaker: the page does.
import type { Track } from '@purpleume/rtc';

import { initialSpeakerState, nextSpeaker } from './speaker';

type Meter = { sid: string; source: MediaStreamAudioSourceNode; analyser: AnalyserNode };

export class SpeakerMeter {
  readonly #context = new AudioContext();
  readonly #meters = new Map<string, Meter>();
  readonly #timer: ReturnType<typeof setInterval>;

  /** Calls `onSpeaker` with the identity of the person speaking, or undefined. */
  constructor(onSpeaker: (identity: string | undefined) => void) {
    let state = initialSpeakerState;
    const samples = new Float32Array(512);
    this.#timer = setInterval(() => {
      const raw: Record<string, number> = {};
      for (const [identity, { analyser }] of this.#meters) {
        analyser.getFloatTimeDomainData(samples);
        let sum = 0;
        for (const s of samples) sum += s * s;
        raw[identity] = Math.sqrt(sum / samples.length);
      }
      state = nextSpeaker(state, raw, performance.now());
      onSpeaker(state.speaker);
    }, 150);
  }

  /** One meter per unmuted microphone track, by identity; a new track replaces the meter. */
  update(microphones: ReadonlyMap<string, Track>): void {
    void this.#context.resume().catch(() => {});
    for (const [identity, meter] of this.#meters) {
      if (microphones.get(identity)?.sid !== meter.sid) {
        meter.source.disconnect();
        this.#meters.delete(identity);
      }
    }
    for (const [identity, track] of microphones) {
      if (this.#meters.has(identity)) continue;
      const source = this.#context.createMediaStreamSource(new MediaStream([track.mediaStreamTrack]));
      const analyser = this.#context.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser); // not to the speakers: the <audio> elements play the sound
      this.#meters.set(identity, { sid: track.sid, source, analyser });
    }
  }

  stop(): void {
    clearInterval(this.#timer);
    for (const meter of this.#meters.values()) meter.source.disconnect();
    this.#meters.clear();
    void this.#context.close().catch(() => {});
  }
}
