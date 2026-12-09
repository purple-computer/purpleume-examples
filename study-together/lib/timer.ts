// The shared Pomodoro timer. Its state is a start time and two lengths; the
// countdown is computed from them, so every page that has the same state
// shows the same phase. The state travels between pages as room messages
// (topic "timer"), carrying how long ago the timer started rather than a
// clock time, so that the clocks of the computers do not have to agree.

export type Timer = { focus: number; rest: number; startedAt: number };
export type Phase = { phase: 'focus' | 'break' | 'idle'; remainingMs: number; round: number };

export const DEFAULT_FOCUS = 25;
export const DEFAULT_REST = 5;

/** Where the timer is at `now`: focus, break, or idle when nobody started it. */
export function phaseAt(timer: Timer | null, now: number): Phase {
  if (!timer) return { phase: 'idle', remainingMs: 0, round: 0 };
  const focusMs = timer.focus * 60_000;
  const cycleMs = focusMs + timer.rest * 60_000;
  const elapsed = Math.max(0, now - timer.startedAt);
  const round = Math.floor(elapsed / cycleMs) + 1;
  const inCycle = elapsed % cycleMs;
  return inCycle < focusMs
    ? { phase: 'focus', remainingMs: focusMs - inCycle, round }
    : { phase: 'break', remainingMs: cycleMs - inCycle, round };
}

/** "mm:ss" */
export function clock(ms: number): string {
  const s = Math.ceil(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** What a "timer" message says. */
export type TimerMessage = { action: 'start' | 'state'; focus: number; rest: number; elapsedMs: number } | { action: 'stop' };

/** The payload of a "timer" message for this state, at `now`. */
export function encode(action: 'start' | 'state' | 'stop', timer: Timer | null, now: number): string {
  if (action === 'stop' || !timer) return JSON.stringify({ action: 'stop' });
  return JSON.stringify({ action, focus: timer.focus, rest: timer.rest, elapsedMs: Math.max(0, now - timer.startedAt) });
}

/**
 * Reads a "timer" message from another participant, or null when it is not
 * one. Anyone in the room can send messages, so lengths and times are checked.
 */
export function decode(payload: string): TimerMessage | null {
  let m: unknown;
  try {
    m = JSON.parse(payload);
  } catch {
    return null;
  }
  if (!m || typeof m !== 'object') return null;
  const { action, focus, rest, elapsedMs } = m as Record<string, unknown>;
  if (action === 'stop') return { action };
  if (action !== 'start' && action !== 'state') return null;
  const minutes = (v: unknown) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 120;
  if (!minutes(focus) || !minutes(rest)) return null;
  if (typeof elapsedMs !== 'number' || !(elapsedMs >= 0) || elapsedMs > 24 * 3600_000) return null;
  return { action, focus: focus as number, rest: rest as number, elapsedMs };
}

/** The timer a message sets, received at `now`. */
export function apply(message: TimerMessage, now: number): Timer | null {
  if (message.action === 'stop') return null;
  return { focus: message.focus, rest: message.rest, startedAt: now - message.elapsedMs };
}

/**
 * Whether this page answers a newcomer's request for the timer: the three
 * participants with the smallest identities among those already there do, so
 * that a few pages answer and not all of them. Three, not one, because a
 * participant whose page closed without leaving stays listed for a while and
 * would never answer.
 */
export function answers(me: string, others: readonly string[], newcomer: string, count = 3): boolean {
  return [me, ...others]
    .filter((id) => id !== newcomer)
    .sort()
    .slice(0, count)
    .includes(me);
}
