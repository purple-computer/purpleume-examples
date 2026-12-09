// Who is speaking, from the audio level of each microphone. The page measures
// the levels (Web Audio, in app/composables/useActiveSpeaker.ts); this file decides,
// so that the decision can be tested without a browser.

/** Below this level (RMS of samples between -1 and 1) nobody counts as speaking. */
export const THRESHOLD = 0.02;
/** How long a new speaker has to be the loudest before the highlight moves. */
export const SWITCH_MS = 600;
/** How long the highlight stays after the speaker went quiet. */
export const HOLD_MS = 1500;

export type SpeakerState = {
  /** Smoothed level per identity. */
  levels: Record<string, number>;
  speaker: string | undefined;
  /** The loudest other identity, and since when it has been the loudest. */
  candidate?: { identity: string; since: number };
  /** When the current speaker was last above the threshold. */
  heardAt: number;
};

export const initialSpeakerState: SpeakerState = { levels: {}, speaker: undefined, heardAt: 0 };

/**
 * Takes the latest raw levels and returns the next state. Levels are smoothed
 * so that one loud syllable does not move the highlight, and a short pause
 * does not take it away.
 */
export function nextSpeaker(state: SpeakerState, raw: Record<string, number>, now: number): SpeakerState {
  const levels: Record<string, number> = {};
  for (const [identity, level] of Object.entries(raw)) {
    levels[identity] = 0.6 * (state.levels[identity] ?? 0) + 0.4 * level;
  }

  let loudest: string | undefined;
  for (const [identity, level] of Object.entries(levels)) {
    if (level >= THRESHOLD && (loudest === undefined || level > (levels[loudest] ?? 0))) loudest = identity;
  }

  let { speaker, heardAt, candidate } = state;
  if (speaker !== undefined && !(speaker in levels)) speaker = undefined; // left the meeting
  if (speaker !== undefined && (levels[speaker] ?? 0) >= THRESHOLD) heardAt = now;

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
