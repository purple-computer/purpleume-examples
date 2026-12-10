// The waiting room's rules, kept apart from React so that they can be tested.
import { ServerError, type VisitStatus } from './api';

/** How often the waiting room asks, and for how long at most before it stops. */
export const POLL_MS = 3000;
export const WAIT_LIMIT_MS = 60 * 60 * 1000;

export type Next = { kind: 'admitted' } | { kind: 'ended'; text: string } | { kind: 'wait'; problem: string };

/** What a status answer, or a failed request, means for the waiting room. */
export function afterPoll(result: VisitStatus | unknown): Next {
  if (result === 'admitted') return { kind: 'admitted' };
  if (result === 'ended') return { kind: 'ended', text: 'The visit has ended.' };
  if (result instanceof ServerError && [401, 404, 409, 410].includes(result.status)) return { kind: 'ended', text: result.message };
  if (result instanceof Error) return { kind: 'wait', problem: 'Connection to the clinic lost. Trying again...' };
  return { kind: 'wait', problem: '' };
}

/** Why the visit's room ended, in words. */
export function endedText(reason: string): string {
  if (reason === 'room_closed') return 'The visit has ended.';
  if (reason === 'client_initiated') return 'You left the visit.';
  return `The connection ended: ${reason}.`;
}

/** The round trip to purpleUMe, measured before the visit, in words. */
export function rttText(rttMs: number | null): string {
  if (rttMs === null) return 'The connection could not be measured. Run the network test at purpleume.com/network-test if the visit does not connect.';
  const ms = Math.round(rttMs);
  return ms > 300 ? `Round trip: ${ms} ms. That is slow: move closer to the Wi-Fi router if you can.` : `Round trip: ${ms} ms.`;
}
