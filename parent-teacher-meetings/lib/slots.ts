// The evening's slots and their bookings: the app's own state. A parent gets
// a token only while their slot is open, and the slot's room is closed at its end.
import { randomBytes } from 'node:crypto';

import type { Kv } from './kv';

export const SLOT_MINUTES = 10;
/** Seconds before the end when both sides get the warning. */
export const WARNING_SECONDS = 120;
/** How long the evening is kept. */
const KEEP_SECONDS = 2 * 24 * 3600;

export interface Booking {
  parentName: string;
  childName: string;
}

export interface Slot {
  id: string;
  /** Milliseconds since the epoch. */
  start: number;
  end: number;
  booking?: Booking;
  /** The teacher pressed Next and let this family in before the start. */
  openedAt?: number;
  /** The two-minute warning was sent. */
  warnedAt?: number;
  /** The room was closed: at the end, or by Next. */
  closedAt?: number;
}

export type Phase = 'early' | 'open' | 'over';

/** One room per slot. Nobody types or sees the name. */
export const roomOf = (slot: Pick<Slot, 'id'>) => `ptm-${slot.id}`;

export function phaseOf(slot: Slot, now: number): Phase {
  if (slot.closedAt || now >= slot.end) return 'over';
  if (slot.openedAt || now >= slot.start) return 'open';
  return 'early';
}

export async function listSlots(kv: Kv): Promise<Slot[]> {
  return (await kv.get<Slot[]>('slots')) ?? [];
}

async function saveSlots(kv: Kv, slots: Slot[]): Promise<void> {
  await kv.set('slots', slots.sort((a, b) => a.start - b.start), KEEP_SECONDS);
}

export async function updateSlot(kv: Kv, id: string, change: (s: Slot) => Slot): Promise<Slot | null> {
  const slots = await listSlots(kv);
  const i = slots.findIndex((s) => s.id === id);
  if (i < 0) return null;
  slots[i] = change(slots[i]);
  await saveSlots(kv, slots);
  return slots[i];
}

/** Adds `count` back-to-back slots from `start`. */
export async function addSlots(kv: Kv, start: number, count: number): Promise<Slot[]> {
  const added: Slot[] = [];
  for (let i = 0; i < count; i++) {
    const s = start + i * SLOT_MINUTES * 60_000;
    added.push({ id: randomBytes(6).toString('hex'), start: s, end: s + SLOT_MINUTES * 60_000 });
  }
  await saveSlots(kv, [...(await listSlots(kv)), ...added]);
  return added;
}

/**
 * Books a free slot. The claim on the slot is set-if-absent, so two parents
 * cannot book the same slot. Answers the code of the parent's link.
 */
export async function book(kv: Kv, slotId: string, booking: Booking, now: number): Promise<{ code: string } | { error: 'missing' | 'over' | 'taken' }> {
  const slot = (await listSlots(kv)).find((s) => s.id === slotId);
  if (!slot) return { error: 'missing' };
  if (phaseOf(slot, now) === 'over') return { error: 'over' };
  const code = randomBytes(16).toString('base64url');
  if (!(await kv.add(`claim:${slotId}`, code, KEEP_SECONDS))) return { error: 'taken' };
  await kv.set(`booking:${code}`, slotId, KEEP_SECONDS);
  await updateSlot(kv, slotId, (s) => ({ ...s, booking }));
  return { code };
}

/** The slot of a booking link, or null. */
export async function slotOfCode(kv: Kv, code: string): Promise<Slot | null> {
  if (!/^[\w-]{22}$/.test(code)) return null;
  const id = await kv.get<string>(`booking:${code}`);
  return id ? ((await listSlots(kv)).find((s) => s.id === id) ?? null) : null;
}

/** The slot the teacher is in now: the first booked one that is open. */
export function currentSlot(slots: Slot[], now: number): Slot | undefined {
  return slots.find((s) => s.booking && phaseOf(s, now) === 'open');
}

/** The next booked slot that has not started. */
export function nextSlot(slots: Slot[], now: number): Slot | undefined {
  return slots.find((s) => s.booking && phaseOf(s, now) === 'early');
}

/** Seconds a token for this slot is valid: until the slot ends, at least a minute. */
export function ttlFor(slot: Slot, now: number): number {
  return Math.max(60, Math.ceil((slot.end - now) / 1000));
}
