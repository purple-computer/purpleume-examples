// The speaking indicator: purpleUMe does not compute it, the page does, from
// the level of each microphone (Web Audio). These are the rules, as plain
// functions for the page and the tests.

/** RMS of a block of samples from an AnalyserNode (-1..1). */
export function rms(samples: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return samples.length ? Math.sqrt(sum / samples.length) : 0;
}

/** Above this level someone is talking. */
export const SPEAKING_LEVEL = 0.02;
/** The ring stays this long after the level drops, so it does not flicker between words. */
export const HOLD_MS = 400;

/**
 * Who is speaking now: everyone above the level, and everyone who was above
 * it less than HOLD_MS ago. `lastLoud` is updated in place.
 */
export function speaking(levels: ReadonlyMap<string, number>, lastLoud: Map<string, number>, now: number): Set<string> {
  for (const [id, level] of levels) if (level >= SPEAKING_LEVEL) lastLoud.set(id, now);
  const out = new Set<string>();
  for (const [id, t] of lastLoud) {
    if (!levels.has(id)) lastLoud.delete(id);
    else if (now - t < HOLD_MS) out.add(id);
  }
  return out;
}
