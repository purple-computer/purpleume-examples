// Where the queue of visitors and the rate-limit counters live. Two
// implementations with the same methods: memory (one process: your computer,
// Render, Docker) and Upstash Redis (Vercel, where every request may run in a
// new instance).
//
// A ticket is one visitor's call:
//   { id, keyHash, name, page, origin, state, createdAt, agent, agentName }
// state is "waiting" until an agent answers, then "accepted", then "ended".

/** A waiting visitor whose widget has not asked for this long has left. */
export const WAIT_SECONDS = 30;
/** How long an answered call is kept, so that both sides can reconnect. */
export const CALL_SECONDS = 2 * 3600;
/** How long an ended call is remembered, so that the widget learns it ended. */
export const ENDED_SECONDS = 600;
/** At most this many people wait at once; the next ones are told to try later. */
export const MAX_WAITING = 50;

export function roomOf(ticketId) {
  return `support-${ticketId}`;
}

/** The ticket as stored in Redis (strings) or memory, with numbers as numbers. */
export function normalize(raw) {
  if (!raw || !raw.id) return null;
  return {
    id: String(raw.id),
    keyHash: String(raw.keyHash ?? ''),
    name: String(raw.name ?? ''),
    page: String(raw.page ?? ''),
    origin: String(raw.origin ?? ''),
    state: String(raw.state),
    createdAt: Number(raw.createdAt),
    agent: String(raw.agent ?? ''),
    agentName: String(raw.agentName ?? ''),
  };
}
