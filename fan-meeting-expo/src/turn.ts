// The fan's side of a turn, kept apart from React so that it can be tested.
import type { Turn } from './api';

/** Ticket codes are random UUIDs (lowercase hex and dashes). */
const CODE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;

/**
 * The ticket code in what the fan typed or pasted: the code itself, the
 * ticket link of the web page (`https://.../?code=<code>`) or the app's link
 * (`fanmeeting://?code=<code>`).
 */
export function ticketCodeFrom(input: string): string | null {
  const m = input.trim().toLowerCase().match(CODE);
  return m ? m[0] : null;
}

export type Screen = 'ticket' | 'queued' | 'call' | 'thanks';

/** Which screen a polled turn means. `unused` after a call: the fan did not join in time, and queues again. */
export function screenOf(turn: Turn | null): Screen {
  if (!turn || turn.status === 'unused') return 'ticket';
  if (turn.status === 'queued') return 'queued';
  if (turn.status === 'used') return 'thanks';
  return 'call'; // called or live
}

/**
 * When the turn ends on this phone's clock. The poll gives one end time,
 * the server's `turn` message another, sooner; the later of the two wins.
 * `offset` is the server's clock minus the phone's.
 */
export function endsAtHere(polled: number, fromMessage: number, offset: number): number {
  const end = Math.max(polled, fromMessage);
  return end ? end - offset : 0;
}

/** The end time in the server's `turn` message, `{"endsAt": ...}`; 0 for anything else. */
export function endsAtOfMessage(payload: string): number {
  try {
    const endsAt = (JSON.parse(payload) as { endsAt?: unknown }).endsAt;
    return typeof endsAt === 'number' && Number.isFinite(endsAt) ? endsAt : 0;
  } catch {
    return 0;
  }
}

/** The countdown: "m:ss", with a nudge in the last ten seconds. */
export function countdown(endsAt: number, now: number): string {
  if (!endsAt) return 'The countdown starts when both of you are in the room.';
  const left = Math.max(0, Math.ceil((endsAt - now) / 1000));
  const clock = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  return left <= 10 && left > 0 ? `${clock} - time to say goodbye` : clock;
}
