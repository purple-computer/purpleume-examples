// The show's rules in the store: who hosts, the card on screen, orders. No
// Nuxt or h3 in here, so the tests call it directly.
import { randomUUID, timingSafeEqual } from 'node:crypto';

import { product, type Card } from '../../shared/products';
import { withLock, type Kv } from './kv';

export type Role = 'host' | 'viewer';

export interface Session {
  id: string;
  name: string;
  role: Role;
}

/** The identity in the room starts with the role: host-..., viewer-... */
export function identityOf(s: Session): string {
  return `${s.role}-${s.id}`;
}

/**
 * True when `given` is the host passcode. With no passcode set, or one shorter
 * than 12 characters, nobody can host.
 */
export function passcodeMatches(want: string, given: string): boolean {
  if (want.length < 12) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Counts a wrong passcode; true once an address has tried more than 10 times in ten minutes. */
export async function tooManyTries(store: Kv, ip: string, now = Date.now()): Promise<boolean> {
  const window = Math.floor(now / 600_000);
  return (await store.incr(`tries:${ip || 'unknown'}:${window}`, 600)) > 10;
}

/** The card of a product, with the sold count from the store. */
export async function cardOf(store: Kv, id: string, currency: string): Promise<Card | null> {
  const p = product(id);
  if (!p) return null;
  const sold = Number((await store.get<number>(`sold:${id}`)) ?? 0);
  return { id: p.id, name: p.name, price: p.price, currency, stock: Math.max(0, p.stock - sold), sold };
}

export async function currentCard(store: Kv, room: string, currency: string): Promise<Card | null> {
  const id = await store.get<string>(`current:${room}`);
  return id ? cardOf(store, id, currency) : null;
}

export async function setCurrent(store: Kv, room: string, id: string): Promise<void> {
  await store.set(`current:${room}`, id);
}

export type Order = { id: string; productId: string; buyer: string; amount: number; currency: string; at: number };

/**
 * Takes one of the product's stock for the buyer, or says it is sold out. The
 * lock keeps two buyers of the last item from both getting it.
 */
export async function order(store: Kv, productId: string, buyer: string, currency: string): Promise<{ order: Order; card: Card } | 'sold_out' | 'not_found'> {
  return withLock(store, `stock:${productId}`, async () => {
    const card = await cardOf(store, productId, currency);
    if (!card) return 'not_found';
    if (card.stock <= 0) return 'sold_out';
    await store.incr(`sold:${productId}`);
    const o: Order = { id: `ord_${randomUUID()}`, productId, buyer, amount: card.price, currency: card.currency, at: Date.now() };
    await store.push('orders', o, 1000);
    return { order: o, card: { ...card, stock: card.stock - 1, sold: card.sold + 1 } };
  });
}
