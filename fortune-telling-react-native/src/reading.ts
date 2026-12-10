// What the app shows for a reading, without screens: money, minutes and the
// state of the reading in words. Plain functions, so the tests run in Node.
import type { ReadingView } from './api';

/** An amount in the smallest unit of the currency (cents, yen), as text. */
export function money(amount: number, currency: string): string {
  const c = currency.toUpperCase();
  // Currencies without a minor unit, such as JPY, are counted in whole units.
  const zeroDecimal = ['JPY', 'KRW', 'VND', 'CLP', 'ISK', 'UGX', 'XAF', 'XOF'].includes(c);
  return zeroDecimal ? `${amount} ${c}` : `${(amount / 100).toFixed(2)} ${c}`;
}

/** The hold the client agrees to: the longest the reading may last, at the price of a minute. */
export function holdAmount(minutes: number, pricePerMinute: number): number {
  return minutes * pricePerMinute;
}

/** "3:07" for seconds spent together. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export type Step = 'pay' | 'join' | 'charging' | 'done' | 'expired';

/** Where the client is with a reading. */
export function stepOf(r: Pick<ReadingView, 'status' | 'ended'>): Step {
  if (r.status === 'pending') return 'pay';
  if (r.status === 'expired') return 'expired';
  if (r.status === 'authorized' && !r.ended) return 'join';
  if (r.status === 'charged' || r.status === 'released') return 'done';
  return 'charging';
}

/** The words for the end of a reading. */
export function outcome(r: Pick<ReadingView, 'status' | 'billedMinutes' | 'amount' | 'currency'>): string {
  if (r.status === 'charged' && r.amount !== null) {
    return `You were charged ${money(r.amount, r.currency)} for ${r.billedMinutes} minute${r.billedMinutes === 1 ? '' : 's'}. The rest of the hold is released.`;
  }
  if (r.status === 'released') return 'Nothing was charged. The hold on your card is released.';
  if (r.status === 'expired') return 'The payment was not completed.';
  return 'Counting the minutes...';
}
