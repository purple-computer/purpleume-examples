// Bookings: your data. Each one has its own room name, made from its id, and
// a time window in which its two people may get a token.
import { randomBytes } from 'node:crypto';

import type { Kv } from './kv';
import type { Rest } from './purpleume';
import { TUTOR } from './users';

/** One connection of one person, from the webhooks. Times in milliseconds. */
export interface Presence {
  sid: string;
  identity: string;
  joinedAt?: number;
  leftAt?: number;
}

export interface Booking {
  id: string;
  room: string;
  host: string;
  client: string;
  /** Milliseconds since 1970 (UTC). Shown in the viewer's time zone by the page only. */
  startsAt: number;
  endsAt: number;
  closedAt: number | null;
  presence: Presence[];
}

/** The Join button opens this long before the start. */
export const EARLY_MS = 10 * 60_000;
export const MAX_MINUTES = 120;

export const roomOf = (id: string) => `booking-${id}`;
export const bookingOfRoom = (room: string) => /^booking-([0-9a-f]{8})$/.exec(room)?.[1] ?? null;
export const identityOf = (userId: string) => `user-${userId}`;

export type Window = 'early' | 'open' | 'ended';

export function windowOf(b: Booking, now: number): Window {
  if (now < b.startsAt - EARLY_MS) return 'early';
  if (now >= b.endsAt || b.closedAt !== null) return 'ended';
  return 'open';
}

/** Seconds until the slot ends, so a token does not outlive it (60 at least, as tokens require). */
export function ttlUntilEnd(b: Booking, now: number): number {
  return Math.max(60, Math.ceil((b.endsAt - now) / 1000));
}

export function parseNew(body: unknown, now: number): { startsAt: number; minutes: number } | { error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const startsAt = Number(b.startsAt);
  const minutes = Number(b.minutes);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_MINUTES) return { error: `minutes: 1 to ${MAX_MINUTES}` };
  if (!Number.isFinite(startsAt) || startsAt < now - 60_000 || startsAt > now + 30 * 24 * 3600_000) return { error: 'startsAt: from now to 30 days ahead' };
  return { startsAt, minutes };
}

export async function createBooking(kv: Kv, client: string, startsAt: number, minutes: number): Promise<Booking> {
  const id = randomBytes(4).toString('hex');
  const booking: Booking = { id, room: roomOf(id), host: TUTOR, client, startsAt, endsAt: startsAt + minutes * 60_000, closedAt: null, presence: [] };
  await save(kv, booking);
  await kv.push('bookings', id, 200);
  return booking;
}

export const getBooking = (kv: Kv, id: string) => (/^[0-9a-f]{8}$/.test(id) ? kv.get<Booking>(`booking:${id}`) : Promise.resolve(null));
export const save = (kv: Kv, b: Booking) => kv.set(`booking:${b.id}`, b);

export async function allBookings(kv: Kv): Promise<Booking[]> {
  const ids = await kv.list<string>('bookings');
  return (await Promise.all(ids.map((id) => getBooking(kv, id)))).filter((b): b is Booking => b !== null);
}

export const isOnBooking = (b: Booking, userId: string) => b.host === userId || b.client === userId;

/**
 * Closes the rooms of bookings whose slot has ended. Run every minute by the
 * cron route, by the server's own timer, and after status requests.
 */
export async function closeEnded(kv: Kv, api: Rest, now: number): Promise<string[]> {
  const closed: string[] = [];
  for (const b of await allBookings(kv)) {
    if (b.closedAt !== null || now < b.endsAt) continue;
    try {
      // Everyone still in the room is disconnected with room_closed.
      await api.rooms.close(b.room);
    } catch (err) {
      // not_found: nobody is in the room, which is closed enough.
      if ((err as { code?: string }).code !== 'not_found') {
        console.error(`close ${b.room}:`, err);
        continue;
      }
    }
    await save(kv, { ...b, closedAt: now });
    closed.push(b.room);
  }
  return closed;
}

/** Merges one webhook into the booking's presence. Repeats and any order give the same result. */
export function addPresence(b: Booking, update: { sid: string; identity: string; joinedAt?: number; leftAt?: number }): Booking {
  const old = b.presence.find((p) => p.sid === update.sid);
  const merged: Presence = { ...old, ...update };
  return { ...b, presence: [...b.presence.filter((p) => p.sid !== update.sid), merged] };
}

/** Per person: first join, last leave and seconds in the room. */
export function attendance(b: Booking, now: number): { identity: string; firstJoin: number; lastLeave: number | null; seconds: number }[] {
  const people = new Map<string, Presence[]>();
  for (const p of b.presence) if (p.joinedAt !== undefined) people.set(p.identity, [...(people.get(p.identity) ?? []), p]);
  return [...people].map(([identity, list]) => {
    const end = (p: Presence) => p.leftAt ?? Math.min(now, b.closedAt ?? now);
    const open = list.some((p) => p.leftAt === undefined);
    return {
      identity,
      firstJoin: Math.min(...list.map((p) => p.joinedAt!)),
      lastLeave: open ? null : Math.max(...list.map((p) => p.leftAt!)),
      seconds: Math.round(list.reduce((s, p) => s + Math.max(0, end(p) - p.joinedAt!), 0) / 1000),
    };
  });
}
