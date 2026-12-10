// Where the waiting queue, the current calls, bans and rate-limit counters
// live. Two implementations: memory (lib/memory-store.mjs, one process) and
// Upstash Redis (lib/redis-store.mjs, Vercel, where every request may run in
// a new instance). Both have:
//   match(id, ip)   pairs the user with someone waiting, or puts them in the
//                   queue: { status: 'waiting' | 'banned' } or
//                   { status: 'matched', room, peer }
//   leave(id)       out of the queue and out of their match
//   call(id)        the call the user was last matched into: { room, peer, peerIp, ip }
//   ban(id, ip, seconds)
//   hit(key, limit, windowSeconds)  false when the request is over the limit
import { randomUUID } from 'node:crypto';

/** A waiting user who has not asked for 15 seconds has left. */
export const WAITING_TTL_SECONDS = 15;
/** Two people who were paired are not paired again for this long. */
export const RECENT_SECONDS = 300;
/** How long a call is remembered, so that it can still be reported. */
export const CALL_SECONDS = 2 * 3600;
/** How many people in the queue are looked at for one match. */
export const SCAN = 50;
/** How long someone who was reported stays out of matching. */
export const BAN_SECONDS = 24 * 3600;

export function newRoomName() {
  return `voice-${randomUUID()}`;
}
