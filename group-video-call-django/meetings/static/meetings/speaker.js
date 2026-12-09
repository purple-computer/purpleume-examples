// Who is speaking, from the audio level of each microphone. meeting.js
// measures the levels with Web Audio; this file decides.

/** Below this level (RMS of samples between -1 and 1) nobody counts as speaking. */
export const THRESHOLD = 0.02;
/** How long a new speaker has to be the loudest before the highlight moves. */
export const SWITCH_MS = 600;
/** How long the highlight stays after the speaker went quiet. */
export const HOLD_MS = 1500;

export const initialSpeakerState = { levels: {}, speaker: undefined, candidate: undefined, heardAt: 0 };

/**
 * Takes the latest raw levels ({ identity: level }) and returns the next
 * state. Levels are smoothed so that one loud syllable does not move the
 * highlight, and a short pause does not take it away.
 */
export function nextSpeaker(state, raw, now) {
  const levels = {};
  for (const [identity, level] of Object.entries(raw)) {
    levels[identity] = 0.6 * (state.levels[identity] ?? 0) + 0.4 * level;
  }

  let loudest;
  for (const [identity, level] of Object.entries(levels)) {
    if (level >= THRESHOLD && (loudest === undefined || level > levels[loudest])) loudest = identity;
  }

  let { speaker, heardAt, candidate } = state;
  if (speaker !== undefined && !(speaker in levels)) speaker = undefined; // left the meeting
  if (speaker !== undefined && levels[speaker] >= THRESHOLD) heardAt = now;

  if (loudest === undefined || loudest === speaker) {
    candidate = undefined;
  } else if (speaker === undefined || now - heardAt >= HOLD_MS) {
    // Nobody holds the highlight: the loudest takes it at once.
    speaker = loudest;
    heardAt = now;
    candidate = undefined;
  } else if (candidate?.identity === loudest) {
    if (now - candidate.since >= SWITCH_MS) {
      speaker = loudest;
      heardAt = now;
      candidate = undefined;
    }
  } else {
    candidate = { identity: loudest, since: now };
  }

  if (speaker !== undefined && now - heardAt >= HOLD_MS && (levels[speaker] ?? 0) < THRESHOLD) speaker = undefined;
  return { levels, speaker, candidate, heardAt };
}

/** Measures every microphone with an AnalyserNode and calls `onSpeaker` with the identity of the speaker. */
export class ActiveSpeaker {
  constructor(onSpeaker) {
    this.context = new AudioContext();
    this.meters = new Map(); // identity -> { sid, source, analyser }
    this.state = initialSpeakerState;
    const samples = new Float32Array(512);
    this.timer = setInterval(() => {
      const raw = {};
      for (const [identity, { analyser }] of this.meters) {
        analyser.getFloatTimeDomainData(samples);
        let sum = 0;
        for (const s of samples) sum += s * s;
        raw[identity] = Math.sqrt(sum / samples.length);
      }
      const before = this.state.speaker;
      this.state = nextSpeaker(this.state, raw, performance.now());
      if (this.state.speaker !== before) onSpeaker(this.state.speaker);
    }, 150);
  }

  /** One meter per unmuted microphone track: `tracks` maps identity to the SDK's Track. */
  update(tracks) {
    void this.context.resume().catch(() => {});
    for (const [identity, meter] of this.meters) {
      if (tracks.get(identity)?.sid !== meter.sid) {
        meter.source.disconnect();
        this.meters.delete(identity);
      }
    }
    for (const [identity, track] of tracks) {
      if (this.meters.has(identity)) continue;
      const source = this.context.createMediaStreamSource(new MediaStream([track.mediaStreamTrack]));
      const analyser = this.context.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser); // not to the speakers: the <audio> elements play the sound
      this.meters.set(identity, { sid: track.sid, source, analyser });
    }
  }

  close() {
    clearInterval(this.timer);
    for (const meter of this.meters.values()) meter.source.disconnect();
    this.meters.clear();
    void this.context.close();
  }
}
