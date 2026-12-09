// The firm's own records: lawyers, slots and appointments. Who may enter an
// appointment's room is decided here: its client and its lawyer, around its
// time, once the firm has confirmed it.
import { randomBytes } from 'node:crypto';

import { kv, update } from './kv';
import { sessionOf } from './session';

/** The firm's lawyers and their practice areas. Your database would hold these. */
export const LAWYERS = [
  { id: 'okafor', name: 'Adaeze Okafor', areas: ['Employment', 'Contracts'] },
  { id: 'lindqvist', name: 'Maja Lindqvist', areas: ['Family', 'Real estate'] },
  { id: 'reyes', name: 'Tomas Reyes', areas: ['Contracts', 'Real estate'] },
] as const;
export const AREAS = [...new Set(LAWYERS.flatMap((l) => l.areas))];
export type LawyerId = (typeof LAWYERS)[number]['id'];
export const lawyerOf = (id: unknown) => LAWYERS.find((l) => l.id === id);

export const SLOT_MINUTES = 30;
/** How early before the start the room can be entered. */
export const EARLY_MINUTES = 10;
/** How far ahead clients can book. */
const BOOKING_DAYS = 3;

export type Appointment = {
  id: string;
  /** A random name: it says nothing about the client or the matter. */
  room: string;
  lawyer: LawyerId;
  area: string;
  /** Milliseconds since the epoch. */
  start: number;
  end: number;
  client: string;
  clientName: string;
  matter: string;
  status: 'pending' | 'confirmed' | 'declined' | 'ended';
  createdAt: number;
};

export type Visitor = { role: 'client'; id: string; name: string } | { role: 'lawyer'; lawyer: LawyerId };

export const clientIdentity = (clientId: string) => `client-${clientId}`;
export const lawyerIdentity = (lawyer: LawyerId) => `lawyer-${lawyer}`;

export function visitorOf(request: Request): Visitor | null {
  return sessionOf<Visitor>(request);
}

export async function appointments(): Promise<Appointment[]> {
  return (await kv().get<Appointment[]>('appointments')) ?? [];
}

export async function appointment(id: string): Promise<Appointment | null> {
  return (await appointments()).find((a) => a.id === id) ?? null;
}

const takes = (a: Appointment) => a.status === 'pending' || a.status === 'confirmed';

/**
 * The slots a lawyer is free, every half hour from the current one for the
 * next days. The current slot is offered while there is time left in it.
 */
export function freeSlots(lawyer: LawyerId, all: Appointment[], now = Date.now()): number[] {
  const step = SLOT_MINUTES * 60_000;
  const first = Math.floor(now / step) * step;
  const taken = new Set(all.filter((a) => a.lawyer === lawyer && takes(a)).map((a) => a.start));
  const slots: number[] = [];
  for (let t = first; t < now + BOOKING_DAYS * 86_400_000; t += step) if (!taken.has(t) && t + step - now > 5 * 60_000) slots.push(t);
  return slots;
}

/** Books a slot, pending the firm's review; an error message when it cannot. */
export async function book(input: { lawyer: LawyerId; area: string; start: number; client: string; clientName: string; matter: string }, now = Date.now()): Promise<Appointment | string> {
  let result: Appointment | string = 'this time is no longer free';
  await update<Appointment[]>(kv(), 'appointments', [], (all) => {
    if (!freeSlots(input.lawyer, all, now).includes(input.start)) return all;
    const id = randomBytes(12).toString('hex');
    const a: Appointment = { ...input, id, room: `consult-${randomBytes(16).toString('hex')}`, end: input.start + SLOT_MINUTES * 60_000, status: 'pending', createdAt: now };
    result = a;
    return [...all, a].slice(-1000);
  });
  return result;
}

/** Changes an appointment's status when it is `from`; the appointment as it is now, or null. */
export async function setStatus(id: string, from: Appointment['status'][], to: Appointment['status']): Promise<Appointment | null> {
  let changed: Appointment | null = null;
  await update<Appointment[]>(kv(), 'appointments', [], (all) =>
    all.map((a) => {
      if (a.id !== id || !from.includes(a.status)) return a;
      changed = { ...a, status: to };
      return changed;
    }),
  );
  return changed;
}

/** Whether the room can be entered now: from a few minutes before the start until the end of the slot. */
export function timeWindow(a: Appointment, now = Date.now()): 'early' | 'open' | 'over' {
  if (now < a.start - EARLY_MINUTES * 60_000) return 'early';
  return now < a.end ? 'open' : 'over';
}

/** The person this visitor is in this appointment, or null when they are neither its client nor its lawyer. */
export function partyOf(v: Visitor | null, a: Appointment): { identity: string; name: string; lawyer: boolean } | null {
  if (v?.role === 'client' && v.id === a.client) return { identity: clientIdentity(v.id), name: a.clientName, lawyer: false };
  if (v?.role === 'lawyer' && v.lawyer === a.lawyer) return { identity: lawyerIdentity(a.lawyer), name: lawyerOf(a.lawyer)!.name, lawyer: true };
  return null;
}

/** Text as typed: no control characters except new lines, at most `max` characters. */
export function clean(value: unknown, max: number, lines = false): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\p{Cc}\p{Cf}]/gu, (c) => (lines && c === '\n' ? c : ' '))
    .trim()
    .slice(0, max);
}
