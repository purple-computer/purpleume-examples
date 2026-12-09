// The parts of the class pages that are plain functions: the identities,
// who is shown large, the messages and the recipe. Used by the browser pages
// and by the tests.

/** The instructor's laptop: face camera and microphone. */
export const INSTRUCTOR = 'instructor';
/** The device over the counter: camera only. */
export const COUNTER = 'instructor-counter';

/**
 * Message topics: students send hands and questions to the instructor, and
 * a sync when they come in; the instructor sends recipe steps.
 */
export const TOPIC = { hand: 'hand', question: 'question', step: 'step', sync: 'sync' } as const;

export type Step = { index: number; total: number; text: string };

/** The recipe as the instructor types it: one step per line, empty lines skipped. */
export function parseRecipe(text: string): string[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 50)
    .map((l) => l.slice(0, 300));
}

export function stepMessage(steps: readonly string[], index: number): string {
  const i = Math.max(0, Math.min(index, steps.length - 1));
  return JSON.stringify({ index: i, total: steps.length, text: steps[i] ?? '' } satisfies Step);
}

/** A step message as a student receives it, or null when it is not one. */
export function parseStep(payload: string): Step | null {
  try {
    const s = JSON.parse(payload) as Partial<Step>;
    if (typeof s.index !== 'number' || typeof s.total !== 'number' || typeof s.text !== 'string') return null;
    return { index: s.index, total: s.total, text: s.text.slice(0, 300) };
  } catch {
    return null;
  }
}

/** A question as sent: trimmed, at most 300 characters. */
export const cleanQuestion = (text: string) => text.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim().slice(0, 300);

/**
 * The raised hands on the instructor's console, from the latest hand message
 * of each student; students who left are dropped.
 */
export function raisedHands(events: readonly { identity: string; payload: string }[], present: ReadonlySet<string>): string[] {
  const state = new Map<string, boolean>();
  for (const e of events) state.set(e.identity, e.payload === 'up');
  return [...state].filter(([id, up]) => up && present.has(id)).map(([id]) => id);
}

/**
 * Who is shown large and who small on a student's page: the counter view
 * large and the face small, or the other way round after a swap. Without a
 * counter device, the face is large. Other students publish nothing.
 */
export function studentLayout<P extends { identity: string }>(people: readonly P[], swapped = false): { large: P | undefined; small: P | undefined } {
  const face = people.find((p) => p.identity === INSTRUCTOR);
  const counter = people.find((p) => p.identity === COUNTER);
  if (!counter) return { large: face, small: undefined };
  return swapped ? { large: face, small: counter } : { large: counter, small: face };
}

/**
 * Sends a message, trying again for a few seconds while the message channel
 * is still opening: right after joining, the first send can be refused with
 * not_connected.
 */
export async function sendWithRetry<T>(send: () => Promise<T>, tries = 6, waitMs = 500): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await send();
    } catch (err) {
      if (i >= tries || (err as { code?: string }).code !== 'not_connected') throw err;
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
}
