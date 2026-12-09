// What the consultation page shows for a booking's status, with no SDK in it,
// so the tests can call it directly.
import type { BookingView } from '#lib/server/views.ts';

import { formatDuration } from './format.ts';

export function statusText(view: BookingView, now: number): string {
  if (view.status === 'pending') return 'Waiting for Stripe to confirm the payment...';
  if (view.status === 'expired') return 'The payment was not completed in time, so the slot was released.';
  if (now >= view.end) return 'Paid. The consultation has ended.';
  if (now >= view.start) return `Paid. In progress, ${formatDuration(view.end - now)} left.`;
  if (now >= view.joinFrom) return `Paid. Starts in ${formatDuration(view.start - now)}. You can join now.`;
  return `Paid. Starts in ${formatDuration(view.start - now)}. You can join ${Math.round((view.start - view.joinFrom) / 60_000)} minutes before the start.`;
}

/** The words for an error code of the token route. */
export function tokenError(code: string | undefined, status: number | undefined): string {
  if (code === 'too_early') return 'It is too early to join.';
  if (code === 'ended') return 'The consultation has ended.';
  if (code === 'not_paid') return 'The booking is not paid.';
  return code ?? `The server answered ${status}.`;
}

/** True when the Join button may be pressed: paid, from joinFrom until a minute before the end. */
export function canJoin(view: BookingView, now: number): boolean {
  return view.status === 'paid' && now >= view.joinFrom && now < view.end - 60_000;
}
