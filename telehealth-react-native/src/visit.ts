// The patient's side of a visit, without screens: reading the visit id from
// what the clinic sent, the waiting room's timing, the chat's retries and
// what the app says when the visit ends. Type imports only, so the tests run
// it in Node.
import type { DisconnectReason } from '@purpleume/react-native';

/** The waiting room asks every three seconds... */
export const POLL_MS = 3_000;
/** ...for an hour at most, then offers Keep waiting. */
export const WAIT_LIMIT_MS = 60 * 60_000;

/**
 * The visit id from what the patient pasted: the link the clinic sent
 * (https://.../visit/<id>) or the id alone. Empty when there is none.
 */
export function visitIdFrom(input: string): string {
  return input.trim().toLowerCase().match(/(?:^|\/visit\/)([0-9a-f]{24})(?:[/?#]|$)/)?.[1] ?? '';
}

/** Whether the waiting room keeps asking, given when it started. */
export function keepPolling(startedAt: number, now: number): boolean {
  return now - startedAt < WAIT_LIMIT_MS;
}

/** What a failed send of a chat line means: try again, or give up. */
export function retryable(code: string | undefined): boolean {
  // Right after joining, the message channel can still be opening.
  return code === 'not_connected';
}

/** Sends with a few tries when the message channel is not open yet. */
export async function sendWithRetry(
  send: () => Promise<unknown>,
  codeOf: (err: unknown) => string | undefined,
  { tries = 5, delayMs = 600, sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) } = {},
): Promise<void> {
  for (let i = 1; ; i++) {
    try {
      await send();
      return;
    } catch (err) {
      if (i >= tries || !retryable(codeOf(err))) throw err;
      await sleep(delayMs);
    }
  }
}

/** What the app says when the call ends, and whether the visit is over. */
export function afterDisconnect(reason: DisconnectReason): { over: boolean; note: string } {
  if (reason === 'room_closed') return { over: true, note: 'The visit has ended.' };
  if (reason === 'kicked') return { over: true, note: 'You were removed from the visit.' };
  if (reason === 'replaced') return { over: true, note: 'You joined the visit on another device.' };
  return { over: false, note: `The connection was lost (${reason}).` };
}

/** What the server said, in the patient's words. */
export function checkInError(status: number, message: string): string {
  if (status === 404) return 'There is no visit with this link. Check the link the clinic sent you.';
  if (status === 409) return 'Someone else has checked in for this visit.';
  if (status === 410) return 'This visit has ended.';
  return message;
}
