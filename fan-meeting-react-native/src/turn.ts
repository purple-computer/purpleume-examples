// The fan's side of the event, kept apart from the views so that the tests run
// it in Node: the ticket code, which screen to show, the end of the turn and
// the countdown. The rules are those of the web page (../fan-meeting/app).

/** GET /api/turn, as the server answers it. */
export type Turn = {
  status: 'unused' | 'queued' | 'called' | 'live' | 'used';
  name: string;
  /** Place in the queue, from 1. */
  position: number;
  turnSeconds: number;
  /** When the turn ends, on the server's clock (ms). 0 until the countdown starts. */
  endsAt: number;
  /** The server's clock when it answered (ms). */
  now: number;
};

/** The topic of the server's message that starts the countdown. */
export const TURN_TOPIC = 'turn';
/** From this many seconds left, the countdown tells both sides to say goodbye. */
export const WARN_SECONDS = 10;

/**
 * The ticket code in what the fan typed or pasted: the code (a UUID) or the
 * ticket link of the web page (https://.../?code=<code>). Null otherwise.
 */
export function ticketCodeFrom(text: string): string | null {
  const t = text.trim().toLowerCase();
  const fromLink = t.match(/[?&]code=([^&#\s]+)/);
  const code = fromLink ? decodeURIComponent(fromLink[1]) : t;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(code) ? code : null;
}

export type Screen = 'ticket' | 'missed' | 'queue' | 'turn' | 'thanks';

/** Which screen the fan sees for an answer of /api/turn (null: no ticket redeemed here). */
export function screenFor(turn: Turn | null): Screen {
  if (!turn) return 'ticket';
  switch (turn.status) {
    case 'unused':
      // Called, did not join in time: the ticket is still good.
      return 'missed';
    case 'queued':
      return 'queue';
    case 'called':
    case 'live':
      return 'turn';
    case 'used':
      return 'thanks';
  }
}

/**
 * The end of the turn on this phone's clock: from the server's `turn`
 * message the moment the countdown starts, or from the polled state. `offset`
 * is the server's clock minus this phone's. 0 while the countdown has not
 * started.
 */
export function endsAtHere(polledEndsAt: number, messageEndsAt: number, offset: number): number {
  const endsAt = Math.max(polledEndsAt, messageEndsAt);
  return endsAt ? endsAt - offset : 0;
}

/** The end time in a `turn` message from the server (no `from`) for this fan, or 0. */
export function endsAtFromMessage(m: { topic?: string; payload: string; from?: unknown }, myIdentity: string): number {
  if (m.topic !== TURN_TOPIC || m.from) return 0;
  try {
    const p = JSON.parse(m.payload) as { fan?: unknown; endsAt?: unknown };
    return p.fan === myIdentity && typeof p.endsAt === 'number' ? p.endsAt : 0;
  } catch {
    return 0;
  }
}

/** The countdown: m:ss, and a warning in the last seconds. */
export function countdown(endsAt: number, now: number): { text: string; warn: boolean } {
  if (!endsAt) return { text: 'The countdown starts when both of you are in the room.', warn: false };
  const left = Math.max(0, Math.ceil((endsAt - now) / 1000));
  const clock = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  const warn = left <= WARN_SECONDS;
  return { text: warn && left > 0 ? `${clock} - time to say goodbye` : clock, warn };
}
