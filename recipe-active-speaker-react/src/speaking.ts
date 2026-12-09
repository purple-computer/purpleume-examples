// Who is speaking: the level detector of your own microphone, the message
// format, and the state built from the others' messages. Nothing here talks
// to purpleUMe, so it is tested without a room.

export const SPEAKING_TOPIC = 'speaking';
/** Level (RMS of the samples, 0 to 1) above which a voice counts. */
export const THRESHOLD = 0.02;
/** Above the threshold this long before "speaking", below it this long before "quiet". */
export const START_MS = 150;
export const STOP_MS = 600;
/** How long the main tile keeps a speaker who went quiet before someone else takes it. */
export const HOLD_MS = 2000;

/** Root mean square of a block of samples. */
export function rms(samples: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return samples.length ? Math.sqrt(sum / samples.length) : 0;
}

/**
 * A speaking flag that does not flicker: it turns on after START_MS above the
 * threshold and off after STOP_MS below it. `update` returns the flag.
 */
export function createDetector(threshold = THRESHOLD, startMs = START_MS, stopMs = STOP_MS) {
  let speaking = false;
  let since: number | null = null;
  return {
    update(level: number, now: number): boolean {
      const loud = level >= threshold;
      if (loud === speaking) since = null;
      else if (since === null) since = now;
      else if (now - since >= (loud ? startMs : stopMs)) {
        speaking = loud;
        since = null;
      }
      return speaking;
    },
  };
}

export function speakingPayload(speaking: boolean): string {
  return JSON.stringify({ speaking });
}

/** The flag in a message, or null for anything else. */
export function parseSpeaking(payload: string): boolean | null {
  try {
    const v = JSON.parse(payload);
    return typeof v?.speaking === 'boolean' ? v.speaking : null;
  } catch {
    return null;
  }
}

export interface Speakers {
  /** Identities speaking now. */
  readonly now: ReadonlySet<string>;
  /** When each identity last spoke (start or stop), ms since the epoch. */
  readonly last: Readonly<Record<string, number>>;
}

export type SpeakersAction =
  | { type: 'speaking'; identity: string; speaking: boolean; at: number }
  | { type: 'gone'; identity: string };

export const EMPTY: Speakers = { now: new Set(), last: {} };

/** A flag that did not change keeps the same state, so nothing re-renders. */
export function speakersReducer(state: Speakers, a: SpeakersAction): Speakers {
  if (a.type === 'gone') {
    if (!state.now.has(a.identity)) return state;
    const now = new Set(state.now);
    now.delete(a.identity);
    return { ...state, now };
  }
  if (state.now.has(a.identity) === a.speaking) return state;
  const now = new Set(state.now);
  if (a.speaking) now.add(a.identity);
  else now.delete(a.identity);
  return { now, last: { ...state.last, [a.identity]: a.at } };
}

/** Identities by most recent speech first; those who never spoke keep their order at the end. */
export function byRecentSpeech<T extends { identity: string }>(people: readonly T[], s: Speakers): T[] {
  return people
    .map((p, i) => ({ p, i }))
    .sort((a, b) => {
      const sa = s.now.has(a.p.identity) ? Infinity : (s.last[a.p.identity] ?? -1);
      const sb = s.now.has(b.p.identity) ? Infinity : (s.last[b.p.identity] ?? -1);
      return sb === sa ? a.i - b.i : sb - sa;
    })
    .map((x) => x.p);
}

/**
 * The identity of the main tile. The current one stays while speaking and for
 * HOLD_MS after; then the most recent speaker takes over. Someone who left is
 * replaced at once.
 */
export function mainSpeaker(current: string | undefined, s: Speakers, present: ReadonlySet<string>, at: number, holdMs = HOLD_MS): string | undefined {
  const keep = current !== undefined && present.has(current) && (s.now.has(current) || at - (s.last[current] ?? 0) < holdMs);
  if (keep) return current;
  const speakingNow = [...s.now].filter((id) => present.has(id)).sort((a, b) => (s.last[b] ?? 0) - (s.last[a] ?? 0));
  if (speakingNow.length) return speakingNow[0];
  return current !== undefined && present.has(current) ? current : undefined;
}
