// The show's server-side rules: who hosts, the room, the card on screen, orders.
import { timingSafeEqual } from 'node:crypto';

import { withLock, type Kv } from './kv';
import { currency, product, type Card } from './products';

export type Role = 'host' | 'viewer';

export interface Session {
  id: string;
  name: string;
  role: Role;
}

export function identityOf(s: Session): string {
  return `${s.role}-${s.id}`;
}

/** One show per deployment. Set SHOW_ROOM to run another one. */
export function roomName(): string {
  return process.env.SHOW_ROOM || 'live-shop';
}

/**
 * True when the passcode is HOST_PASSCODE. Without the variable, or with one
 * shorter than 12 characters, nobody can host.
 */
export function hostPasscode(given: string): boolean {
  const want = process.env.HOST_PASSCODE;
  if (!want || want.length < 12) {
    console.error('Set HOST_PASSCODE to at least 12 characters (see .env.example).');
    return false;
  }
  const a = Buffer.from(given);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Counts a wrong passcode; true once an address has tried more than 10 times in ten minutes. */
export async function tooManyTries(store: Kv, ip: string): Promise<boolean> {
  const window = Math.floor(Date.now() / 600_000);
  return (await store.incr(`tries:${ip || 'unknown'}:${window}`, 600)) > 10;
}

/** The client's address as the hosting platform reports it ("" on your computer). */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  return forwarded ? forwarded.split(',')[0].trim() : '';
}

/** The card of a product, with the sold count from the store. */
export async function cardOf(store: Kv, id: string): Promise<Card | null> {
  const p = product(id);
  if (!p) return null;
  const sold = Number((await store.get<number>(`sold:${id}`)) ?? 0);
  return { id: p.id, name: p.name, price: p.price, currency: currency(), stock: Math.max(0, p.stock - sold), sold };
}

export async function currentCard(store: Kv): Promise<Card | null> {
  const id = await store.get<string>(`current:${roomName()}`);
  return id ? cardOf(store, id) : null;
}

export async function setCurrent(store: Kv, id: string): Promise<void> {
  await store.set(`current:${roomName()}`, id);
}

export type Order = { id: string; productId: string; buyer: string; amount: number; currency: string; at: number };

/**
 * Takes one of the product's stock for the buyer, or says it is sold out. The
 * lock keeps two buyers of the last item from both getting it.
 */
export async function order(store: Kv, productId: string, buyer: string): Promise<{ order: Order; card: Card } | 'sold_out' | 'not_found'> {
  return withLock(store, `stock:${productId}`, async () => {
    const card = await cardOf(store, productId);
    if (!card) return 'not_found';
    if (card.stock <= 0) return 'sold_out';
    await store.incr(`sold:${productId}`);
    const o: Order = { id: `ord_${crypto.randomUUID()}`, productId, buyer, amount: card.price, currency: card.currency, at: Date.now() };
    await store.push('orders', o, 1000);
    return { order: o, card: { ...card, stock: card.stock - 1, sold: card.sold + 1 } };
  });
}
