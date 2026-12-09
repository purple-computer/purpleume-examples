import { overlaps } from './rules';
import { holdsSlot } from './store';
import type { Booking, HoldResult, Notes, PaidResult, Presence, Slot, SlotWithBooking, Store } from './store';

/**
 * The store in this process's memory. It is lost on restart and not shared
 * between processes, so it suits one server process only.
 */
export class MemoryStore implements Store {
  private slotMap = new Map<string, Slot>();
  private bookings = new Map<string, Booking>();
  private notesMap = new Map<string, Notes>();
  private presenceMap = new Map<string, Presence[]>();
  private keys = new Map<string, number>();
  private counters = new Map<string, { count: number; until: number }>();

  constructor(private now: () => number = Date.now) {}

  async addSlot(slot: Slot): Promise<'ok' | 'overlap'> {
    for (const other of this.slotMap.values()) if (overlaps(slot, other)) return 'overlap';
    this.slotMap.set(slot.id, { ...slot });
    return 'ok';
  }

  async deleteSlot(id: string, now: number): Promise<'ok' | 'booked' | 'missing'> {
    const slot = this.slotMap.get(id);
    if (!slot) return 'missing';
    if (holdsSlot(this.bookingOf(slot), now)) return 'booked';
    this.slotMap.delete(id);
    return 'ok';
  }

  async slots(from: number): Promise<SlotWithBooking[]> {
    return [...this.slotMap.values()]
      .filter((s) => s.end > from)
      .sort((a, b) => a.start - b.start)
      .map((s) => ({ slot: { ...s }, booking: copy(this.bookingOf(s)) }));
  }

  async hold(booking: Booking, now: number): Promise<HoldResult> {
    const slot = this.slotMap.get(booking.slotId);
    if (!slot) return 'missing';
    if (holdsSlot(this.bookingOf(slot), now)) return 'taken';
    this.bookings.set(booking.id, { ...booking });
    slot.bookingId = booking.id;
    return 'ok';
  }

  async setCheckout(bookingId: string, sessionId: string, url: string): Promise<void> {
    const b = this.bookings.get(bookingId);
    if (b) Object.assign(b, { checkoutSessionId: sessionId, checkoutUrl: url });
  }

  async booking(id: string): Promise<Booking | null> {
    return copy(this.bookings.get(id) ?? null);
  }

  async markPaid(bookingId: string, sessionId: string, now: number): Promise<PaidResult> {
    const b = this.bookings.get(bookingId);
    if (!b || !sessionId || b.checkoutSessionId !== sessionId) return 'missing';
    if (b.status === 'paid') return 'already';
    const slot = this.slotMap.get(b.slotId);
    if (!slot) return 'conflict';
    const owner = this.bookingOf(slot);
    if (owner && owner.id !== b.id && holdsSlot(owner, now)) return 'conflict';
    b.status = 'paid';
    slot.bookingId = b.id;
    return 'paid';
  }

  async release(bookingId: string, sessionId: string | null): Promise<void> {
    const b = this.bookings.get(bookingId);
    if (!b || b.status !== 'pending' || b.checkoutSessionId !== sessionId) return;
    b.status = 'expired';
    const slot = this.slotMap.get(b.slotId);
    if (slot?.bookingId === b.id) slot.bookingId = null;
  }

  async dueToClose(now: number): Promise<Booking[]> {
    return [...this.bookings.values()].filter((b) => b.status === 'paid' && !b.closed && b.end <= now).map((b) => ({ ...b }));
  }

  async markClosed(bookingId: string): Promise<void> {
    const b = this.bookings.get(bookingId);
    if (b) b.closed = true;
  }

  async notes(bookingId: string): Promise<Notes> {
    return { ...(this.notesMap.get(bookingId) ?? { private: '', summary: '', updatedAt: 0 }) };
  }

  async saveNotes(bookingId: string, patch: Partial<Pick<Notes, 'private' | 'summary'>>, now: number): Promise<void> {
    this.notesMap.set(bookingId, { ...(await this.notes(bookingId)), ...patch, updatedAt: now });
  }

  async addPresence(bookingId: string, presence: Presence): Promise<void> {
    const list = this.presenceMap.get(bookingId) ?? [];
    list.push({ ...presence });
    this.presenceMap.set(bookingId, list);
  }

  async presence(bookingId: string): Promise<Presence[]> {
    return (this.presenceMap.get(bookingId) ?? []).map((p) => ({ ...p }));
  }

  async seen(key: string): Promise<boolean> {
    const until = this.keys.get(key);
    return until !== undefined && until > this.now();
  }

  async remember(key: string, seconds: number): Promise<void> {
    this.keys.set(key, this.now() + seconds * 1000);
  }

  async hit(key: string, limit: number, windowSeconds: number): Promise<boolean> {
    const now = this.now();
    this.sweep(now);
    const c = this.counters.get(key);
    if (!c || c.until <= now) {
      this.counters.set(key, { count: 1, until: now + windowSeconds * 1000 });
      return true;
    }
    c.count++;
    return c.count <= limit;
  }

  private bookingOf(slot: Slot): Booking | null {
    return slot.bookingId ? (this.bookings.get(slot.bookingId) ?? null) : null;
  }

  private lastSweep = 0;

  /** Forgets expired counters and keys, once a minute, so that memory does not grow. */
  private sweep(now: number): void {
    if (now - this.lastSweep < 60_000) return;
    this.lastSweep = now;
    for (const [k, v] of this.counters) if (v.until <= now) this.counters.delete(k);
    for (const [k, v] of this.keys) if (v <= now) this.keys.delete(k);
  }
}

function copy(b: Booking | null): Booking | null {
  return b ? { ...b } : null;
}
