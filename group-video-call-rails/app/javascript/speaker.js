// Who is speaking, from the audio level of each microphone. The page measures
// the levels (Web Audio, in meeting.js); this file decides, so that the
// decision can be tested without a browser.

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
