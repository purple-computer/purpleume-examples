import { decide } from './billing.js';
import type { Reading, Store } from './store.js';

export type SweepDeps = {
  /** `purpleume().rooms.close` in the application, a stub in the tests. */
  closeRoom: (room: string) => Promise<void>;
  /** Captures `amount` or, for 0, releases the hold. `settlePayment` with Stripe in the application. */
  settle: (reading: Reading, amount: number) => Promise<'charged' | 'released'>;
};

/**
 * Looks at every authorized reading and moves it on: ends it when its minutes
 * are used up, the room has been empty for a while, or nobody came; then
 * charges the minutes once the last webhooks had time to arrive. Safe to run
 * often and from several places at once: each step is a change of state in
 * the store that only one caller wins.
 */
export async function sweep(store: Store, deps: SweepDeps, now: number): Promise<string[]> {
  const done: string[] = [];
  for (const reading of await store.active()) {
    try {
      const note = await step(store, deps, reading, now);
      if (note) done.push(`${reading.id}:${note}`);
    } catch (err) {
      // A network error: the next sweep tries again.
      console.error(`reading ${reading.id}:`, err);
    }
  }
  return done;
}

async function step(store: Store, deps: SweepDeps, reading: Reading, now: number): Promise<string | null> {
  const decision = decide(reading, await store.presences(reading.id), now);
  if (decision.kind === 'end') {
    if (!(await store.end(reading.id, decision.reason, now))) return null;
    console.log(JSON.stringify({ event: 'reading_ended', reading: reading.id, reason: decision.reason }));
    if (decision.closeRoom) await closeQuietly(deps, reading.room);
    return `ended:${decision.reason}`;
  }
  if (decision.kind === 'settle') {
    const claimed = await store.claimSettle(reading.id, decision.minutes);
    if (!claimed) return null;
    // A reading whose charge failed before keeps the minutes decided then.
    const minutes = claimed.billedMinutes ?? decision.minutes;
    const amount = minutes * claimed.pricePerMinute;
    try {
      const result = await deps.settle(claimed, amount);
      await store.settled(reading.id, result, result === 'charged' ? amount : 0);
      console.log(JSON.stringify({ event: 'reading_settled', reading: reading.id, minutes, amount, result }));
      return `${result}:${minutes}`;
    } catch (err) {
      await store.settleFailed(reading.id);
      throw err;
    }
  }
  return null;
}

/** Ends a reading now (a button on either page) and closes its room. */
export async function endReading(store: Store, deps: Pick<SweepDeps, 'closeRoom'>, reading: Reading, reason: 'ended_by_reader' | 'ended_by_client', now: number): Promise<boolean> {
  if (!(await store.end(reading.id, reason, now))) return false;
  console.log(JSON.stringify({ event: 'reading_ended', reading: reading.id, reason }));
  await closeQuietly(deps, reading.room);
  return true;
}

async function closeQuietly(deps: Pick<SweepDeps, 'closeRoom'>, room: string): Promise<void> {
  try {
    await deps.closeRoom(room);
  } catch (err) {
    // not_found: nobody is in the room. Anything else goes to the log; the
    // tokens of an ended reading are refused anyway.
    if ((err as { code?: string }).code !== 'not_found') console.error(`closing room ${room}:`, err);
  }
}
