/**
 * The end of the current turn on this computer's clock: from the polled
 * state, or from the server's `turn` message as soon as it arrives, whichever
 * is later. Both are on the server's clock; `offset` is the server's clock
 * minus this computer's.
 */
export function endsAtHere(polled: number, fromMessage: number, offset: number): { endsAt: number; source: 'message' | 'poll' | '' } {
  if (!polled && !fromMessage) return { endsAt: 0, source: '' };
  if (fromMessage >= polled) return { endsAt: fromMessage - offset, source: 'message' };
  return { endsAt: polled - offset, source: 'poll' };
}

/** "m:ss" for the seconds left. */
export function formatLeft(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
