// The museum's own records: tours, tickets, who may speak, and attendance.
// purpleUMe sees only rooms and tokens; the ticket decides the token.
import { randomBytes } from 'node:crypto';

import { kv, update } from './kv';
import { sessionOf } from './session';

/**
 * Tickets per tour. Everyone on a tour is a participant of its room, the
 * guide included: 10 per room on the Free plan, 25 on Pro, 100 on Business.
 */
export const TICKETS_PER_TOUR = 9;

export type Ticket = { code: string; seat: number };
export type Tour = { id: string; title: string; start: number; room: string; tickets: Ticket[] };

export type Visitor = { role: 'visitor'; tour: string; seat: number; name: string } | { role: 'guide' };

export const GUIDE_IDENTITY = 'guide';
/** One identity per ticket: the same ticket in a second browser replaces the first. */
export const visitorIdentity = (seat: number) => `visitor-${seat}`;

export function visitorOf(request: Request): Visitor | null {
  return sessionOf<Visitor>(request);
}

export async function tours(): Promise<Tour[]> {
  return (await kv().get<Tour[]>('tours')) ?? [];
}

export async function tour(id: string): Promise<Tour | null> {
  return (await tours()).find((t) => t.id === id) ?? null;
}

/** A ticket code: hard to guess, and without letters that look alike (0 and O, 1 and I). */
function ticketCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(10);
  const chars = [...bytes].map((b) => alphabet[b % alphabet.length]).join('');
  return `${chars.slice(0, 5)}-${chars.slice(5)}`;
}

export async function createTour(title: string, start: number): Promise<Tour> {
  const id = randomBytes(6).toString('hex');
  const t: Tour = { id, title, start, room: `tour-${id}`, tickets: Array.from({ length: TICKETS_PER_TOUR }, (_, i) => ({ code: ticketCode(), seat: i + 1 })) };
  await update<Tour[]>(kv(), 'tours', [], (all) => [...all, t].slice(-50));
  return t;
}

/** The tour and seat of a ticket code, or null. */
export async function redeem(code: string): Promise<{ tour: Tour; seat: number } | null> {
  const wanted = code.trim().toUpperCase();
  for (const t of await tours()) {
    const ticket = t.tickets.find((x) => x.code === wanted);
    if (ticket) return { tour: t, seat: ticket.seat };
  }
  return null;
}

/** Seats invited to speak on a tour: they keep the microphone for the rest of it. */
export async function speakers(tourId: string): Promise<number[]> {
  return (await kv().get<number[]>(`speakers:${tourId}`)) ?? [];
}

export async function invite(tourId: string, seat: number): Promise<void> {
  await update<number[]>(kv(), `speakers:${tourId}`, [], (s) => (s.includes(seat) ? s : [...s, seat]));
}

/** Counts each visitor once per tour, from participant.joined. */
export async function countArrival(room: string, identity: string): Promise<void> {
  if (!identity.startsWith('visitor-')) return;
  if (await kv().add(`arrived:${room}:${identity}`, 1, 30 * 24 * 3600)) await kv().incr(`attendance:${room}`);
}

export async function attendance(room: string): Promise<number> {
  return Number((await kv().get<number>(`attendance:${room}`)) ?? 0);
}

/** A line of text as typed: no control characters, at most `max` characters. */
export function clean(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}
