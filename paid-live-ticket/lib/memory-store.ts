import type { PaidResult, ReserveResult, Store, Ticket } from './store';

/**
 * The store in this process's memory. It is lost on restart and not shared
 * between processes, so it suits one server process only.
 */
export class MemoryStore implements Store {
  private tickets = new Map<string, Ticket>();
  private byPayment = new Map<string, string>();
  private keys = new Map<string, number>();
  private counters = new Map<string, { count: number; until: number }>();

  constructor(private now: () => number = Date.now) {}

  async reserve(ticket: Ticket, capacity: number, now: number): Promise<ReserveResult> {
    const { paid, held } = await this.counts(now);
    if (paid + held >= capacity) return 'sold_out';
    this.tickets.set(ticket.id, { ...ticket });
    return 'ok';
  }

  async setCheckout(id: string, sessionId: string): Promise<void> {
    const t = this.tickets.get(id);
    if (t) t.checkoutSessionId = sessionId;
  }

  async ticket(id: string): Promise<Ticket | null> {
    const t = this.tickets.get(id);
    return t ? { ...t } : null;
  }

  async markPaid(id: string, sessionId: string, paymentIntent: string | null): Promise<PaidResult> {
    const t = this.tickets.get(id);
    if (!t || !sessionId || t.checkoutSessionId !== sessionId) return 'missing';
    if (t.status === 'paid' || t.status === 'refunded') return 'already';
    t.status = 'paid';
    t.paymentIntent = paymentIntent;
    if (paymentIntent) this.byPayment.set(paymentIntent, id);
    return 'paid';
  }

  async expire(id: string, sessionId: string): Promise<void> {
    const t = this.tickets.get(id);
    if (t && t.status === 'pending' && t.checkoutSessionId === sessionId) t.status = 'expired';
  }

  async refund(paymentIntent: string): Promise<Ticket | null> {
    const id = this.byPayment.get(paymentIntent);
    const t = id ? this.tickets.get(id) : undefined;
    // Also a ticket refunded before: a repeated delivery removes the viewer again.
    if (!t || (t.status !== 'paid' && t.status !== 'refunded')) return null;
    t.status = 'refunded';
    return { ...t };
  }

  async counts(now: number): Promise<{ paid: number; held: number }> {
    let paid = 0;
    let held = 0;
    for (const t of this.tickets.values()) {
      if (t.status === 'paid') paid++;
      else if (t.status === 'pending' && t.holdUntil > now) held++;
    }
    return { paid, held };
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
    let c = this.counters.get(key);
    if (!c || c.until <= now) {
      c = { count: 0, until: now + windowSeconds * 1000 };
      this.counters.set(key, c);
    }
    c.count++;
    return c.count <= limit;
  }
}
