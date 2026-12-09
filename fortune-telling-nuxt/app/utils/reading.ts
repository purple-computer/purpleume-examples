// Words and numbers for the reading pages. Kept apart from the SDK, so that
// the pages rendered on the server can use them without loading
// @purpleume/rtc.
import type { ReadingView } from '~~/server/lib/views';

export type Role = 'reader' | 'client';

/** An amount in the smallest unit of its currency, written out (cents for usd, yen for jpy). */
export function money(minor: number, currency: string): string {
  const f = new Intl.NumberFormat('en', { style: 'currency', currency });
  return f.format(minor / 10 ** (f.resolvedOptions().maximumFractionDigits ?? 2));
}

export function clock(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function statusText(view: ReadingView): string {
  if (view.status === 'pending') return 'Waiting for Stripe to confirm the hold on the card...';
  if (view.status === 'expired') return 'The payment was not completed in time.';
  if (view.status === 'charged') return `Ended. ${view.billedMinutes} ${view.billedMinutes === 1 ? 'minute' : 'minutes'} charged: ${money(view.amount ?? 0, view.currency)}.`;
  if (view.status === 'released') return 'Ended. Nothing was charged, and the hold on the card was released.';
  if (view.ended) return 'Ended. The charge is being worked out...';
  if (view.inRoom.length === 2) return 'In progress.';
  return 'Paid by hold. Join when you are ready; minutes count only while you are both in the call.';
}

export const SPENDING_LIMIT_NOTE: Record<Role, string> = {
  reader: 'The call is not available: your purpleUMe account reached its monthly spending limit. Raise the limit in the dashboard, then join again.',
  client: 'The call is not available right now: this site reached its monthly spending limit. Please contact the reader.',
};

/** Joins are refused, and open rooms closed, once the account reaches its spending limit. */
export function spendingLimit(err: unknown): boolean {
  const e = err as { reason?: unknown; limit?: unknown } | null;
  return e?.reason === 'spending_limit' || e?.limit === 'spending_limit';
}

/** A sentence for a caught error: the route's JSON { error }, or the SDK's code. */
export function describeError(err: unknown): string {
  // $fetch errors carry the route's JSON answer in data.
  const data = (err as { data?: { error?: string } } | null)?.data;
  if (data?.error === 'ended') return 'The reading has ended.';
  if (data?.error === 'not_authorized') return 'The payment is not confirmed yet.';
  if (data?.error) return data.error;
  // The SDK's errors (PurpleumeError) carry a code.
  const code = (err as { code?: unknown } | null)?.code;
  if (code === 'device_permission_denied') return 'Allow the camera and microphone for this site.';
  if (typeof code === 'string') return `${code}: ${(err as Error).message}`;
  return err instanceof Error ? err.message : String(err);
}
