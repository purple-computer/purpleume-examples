// What the app shows for a booking, without screens: money, times, the
// countdown and the state of the booking in words. Plain functions, so the
// tests run in Node.
import type { BookingView } from './api';

/** An amount in the smallest unit of the currency (cents, yen), as text. */
export function money(amount: number, currency: string): string {
  const c = currency.toUpperCase();
  // Currencies without a minor unit, such as JPY, are counted in whole units.
  const zeroDecimal = ['JPY', 'KRW', 'VND', 'CLP', 'ISK', 'UGX', 'XAF', 'XOF'].includes(c);
  return zeroDecimal ? `${amount} ${c}` : `${(amount / 100).toFixed(2)} ${c}`;
}

/** "Mon 14 Dec, 15:00 - 15:30" in the phone's own time zone. */
export function when(start: number, end: number, locale?: string): string {
  const day = new Date(start).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' });
  const time = (t: number) => new Date(t).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  return `${day}, ${time(start)} - ${time(end)}`;
}

/** "2 h 05 min", "4 min 09 s": the time until something. */
export function countdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h} h ${String(m).padStart(2, '0')} min`;
  return `${m} min ${String(s % 60).padStart(2, '0')} s`;
}

/** The difference between the server's clock and the phone's, to count down by the server's. */
export function clockOffset(serverNow: number, phoneNow: number): number {
  return serverNow - phoneNow;
}

export type Step = 'pay' | 'expired' | 'early' | 'join' | 'over';

/** Where the client is with a booking, at the server's time `now`. */
export function stepOf(b: Pick<BookingView, 'status' | 'joinFrom' | 'end'>, now: number): Step {
  if (b.status === 'pending') return 'pay';
  if (b.status === 'expired') return 'expired';
  if (now >= b.end) return 'over';
  return now >= b.joinFrom ? 'join' : 'early';
}

/** What the token route's refusal means for the client. */
export function tokenRefusal(error: string): string {
  if (error === 'not_paid') return 'The payment has not arrived yet.';
  if (error === 'too_early') return 'The consultation opens five minutes before the start.';
  if (error === 'ended') return 'The consultation has ended.';
  return error;
}
