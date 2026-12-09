// The one show this application sells tickets for, from the environment.
import { ConfigError } from './errors';

export type ShowEvent = {
  title: string;
  /** The price of one ticket in the currency's smallest unit (cents for USD). */
  price: number;
  currency: string;
  /** The show's room. Every ticket and the performer join it. */
  room: string;
  /** When the show starts (ms), or null for a show that is always open (to try the sample). */
  startsAt: number | null;
  /** When the doors open: viewers can join from this time (ms). */
  doorsAt: number | null;
  /** When the show ends: no token is minted after this time (ms). */
  endsAt: number | null;
  /** How many tickets are sold at most. */
  capacity: number;
};

/** Viewers can join this long before the start. */
export const DOORS_MINUTES = 30;

/**
 * The room holds the performer and the viewers: Free 10, Pro 25, Business 100
 * participants. Sell one ticket fewer than the room holds, for the performer;
 * a second seat for OBS means one fewer again.
 */
export function readEvent(env: Record<string, string | undefined> = process.env): ShowEvent {
  const title = env.EVENT_TITLE?.trim() || 'Live show';
  const price = Number(env.TICKET_PRICE ?? '');
  if (!Number.isInteger(price) || price < 50) throw new ConfigError('Set TICKET_PRICE to the price in cents, at least 50 (see .env.example).');
  const room = env.EVENT_ROOM?.trim() || 'live-show';
  if (!/^[A-Za-z0-9_.:@-]{1,128}$/.test(room)) throw new ConfigError('EVENT_ROOM may contain A-Z a-z 0-9 _ . : @ - only.');
  const capacity = Number(env.TICKETS_MAX || '9');
  if (!Number.isInteger(capacity) || capacity < 1) throw new ConfigError('Set TICKETS_MAX to a whole number of tickets.');

  let startsAt: number | null = null;
  let endsAt: number | null = null;
  if (env.EVENT_STARTS_AT) {
    startsAt = Date.parse(env.EVENT_STARTS_AT);
    if (Number.isNaN(startsAt)) throw new ConfigError('Set EVENT_STARTS_AT to a date and time such as 2030-01-31T19:00:00Z.');
    const hours = Number(env.EVENT_HOURS || '3');
    if (!(hours > 0 && hours <= 24)) throw new ConfigError('Set EVENT_HOURS to the length of the show in hours, at most 24.');
    endsAt = startsAt + hours * 3600_000;
  }
  return {
    title,
    price,
    currency: (env.CURRENCY || 'usd').toLowerCase(),
    room,
    startsAt,
    doorsAt: startsAt === null ? null : startsAt - DOORS_MINUTES * 60_000,
    endsAt,
    capacity,
  };
}

export type Doors = { open: true; closesAt: number | null } | { open: false; why: 'not_yet' | 'over'; opensAt: number | null };

/** Whether a ticket holder can join now. */
export function doors(event: ShowEvent, now: number): Doors {
  if (event.doorsAt !== null && now < event.doorsAt) return { open: false, why: 'not_yet', opensAt: event.doorsAt };
  if (event.endsAt !== null && now >= event.endsAt) return { open: false, why: 'over', opensAt: null };
  return { open: true, closesAt: event.endsAt };
}

/** Tickets are sold until the end of the show. */
export function onSale(event: ShowEvent, now: number): boolean {
  return event.endsAt === null || now < event.endsAt;
}

// Currencies whose smallest unit is the whole unit (Stripe's zero-decimal currencies).
const ZERO_DECIMAL = new Set(['bif', 'clp', 'djf', 'gnf', 'jpy', 'kmf', 'krw', 'mga', 'pyg', 'rwf', 'ugx', 'vnd', 'vuv', 'xaf', 'xof', 'xpf']);

/** "$12.00" for 1200 in USD, "¥1,500" for 1500 in JPY. */
export function formatPrice(event: ShowEvent): string {
  const amount = ZERO_DECIMAL.has(event.currency) ? event.price : event.price / 100;
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: event.currency.toUpperCase() }).format(amount);
}
