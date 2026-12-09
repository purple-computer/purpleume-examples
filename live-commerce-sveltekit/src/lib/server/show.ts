// What the form action and the endpoints decide, with no SvelteKit in it, so
// the tests can call it with a stand-in for the REST client. The files in
// src/routes pass the store, the REST client and the settings.
import { randomUUID } from 'node:crypto';
import type { AccessToken, PurpleumeClient } from '@purpleume/server';

import type { Card } from '../products.ts';
import type { Kv } from './kv.ts';
import { cardOf, currentCard, identityOf, order, passcodeMatches, setCurrent, tooManyTries, type Order, type Role, type Session } from './shop.ts';

// Seconds a token is valid for joining. The SDK asks again through getToken
// when it reconnects later.
export const TTL = 600;

/** What the routes use of the REST client; the tests pass a stand-in. */
export type Rest = Pick<PurpleumeClient, 'rooms'>;

/** The show's room and where its state lives. */
export type Show = { store: Kv; rest: Rest; room: string; currency: string };

export type Answer<B> = { status: number; body: B | { error: string } };

/** True for the REST API's not_found: the room is not open, or the person is not in it. */
export function notFound(err: unknown): boolean {
  return (err as { code?: string } | null)?.code === 'not_found';
}

/**
 * The join form (the action in +page.server.ts): with the host passcode the visitor
 * hosts; without one they watch. The session goes in the signed cookie.
 */
export async function join(
  store: Kv,
  hostPasscode: string,
  ip: string,
  body: { name?: unknown; passcode?: unknown } | null,
): Promise<Answer<{ role: Role; name: string }> & { session?: Session }> {
  const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 40) : '';
  if (!name) return { status: 400, body: { error: 'enter your name' } };
  const passcode = typeof body?.passcode === 'string' ? body.passcode : '';
  if (passcode && !passcodeMatches(hostPasscode, passcode)) {
    if (await tooManyTries(store, ip)) return { status: 429, body: { error: 'too many tries, wait ten minutes' } };
    return { status: 403, body: { error: 'wrong host passcode' } };
  }
  const role: Role = passcode ? 'host' : 'viewer';
  return { status: 200, body: { role, name }, session: { id: randomUUID().slice(0, 13), name, role } };
}

/** POST /api/token: the host goes on camera; viewers watch and comment. */
export function token(tokens: AccessToken, room: string, session: Session | null): Answer<{ token: string; role: Role; identity: string }> {
  if (!session) return { status: 401, body: { error: 'join first' } };
  const host = session.role === 'host';
  const t = tokens.mint({
    room,
    identity: identityOf(session),
    name: session.name,
    ttl: TTL,
    // Written out: a token without grants allows everything. Viewers may
    // send comments (the message grant) but not appear on camera.
    grants: host
      ? { publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true }
      : { publish: false, subscribe: true, sources: [], message: true },
  });
  return { status: 200, body: { token: t, role: session.role, identity: identityOf(session) } };
}

/** GET /api/show: the product on screen now, for a viewer who arrives late. */
export async function onScreen(show: Show, session: Session | null): Promise<Answer<{ card: Card | null }>> {
  if (!session) return { status: 401, body: { error: 'join first' } };
  return { status: 200, body: { card: await currentCard(show.store, show.room, show.currency) } };
}

/**
 * POST /api/show {"productId"}: the host's Show now. The card is made here
 * from the catalog, so the price and stock come from your data, and sent to
 * everyone in the room as a message from the server.
 */
export async function showNow(show: Show, session: Session | null, productId: string): Promise<Answer<{ card: Card }>> {
  if (!session) return { status: 401, body: { error: 'join first' } };
  if (session.role !== 'host') return { status: 403, body: { error: 'only the host shows products' } };

  // purpleume:excerpt start
  const card = await cardOf(show.store, productId, show.currency);
  if (!card) return { status: 404, body: { error: 'no such product' } };
  await setCurrent(show.store, show.room, card.id);
  try {
    // To everyone in the room (no `to`). Messages from your server arrive
    // without `from`, which is how viewers tell them from a comment.
    await show.rest.rooms.sendMessage(show.room, {
      topic: 'product',
      payload: JSON.stringify(card),
    });
  } catch (err) {
    // not_found: the room is not open yet. Viewers who join read GET /api/show.
    if (!notFound(err)) throw err;
  }
  return { status: 200, body: { card } };
  // purpleume:excerpt end
}

/**
 * POST /api/buy {"productId"}: Buy on the card. This demo takes the order at
 * once; in your app, create the checkout here (Stripe Checkout, your cart)
 * and run the part after `order()` from the payment's webhook instead.
 */
export async function buy(show: Show, session: Session | null, productId: string): Promise<Answer<{ order: Order; card: Card }>> {
  if (!session) return { status: 401, body: { error: 'join first' } };
  // Only the product on screen can be bought from the stream.
  if ((await currentCard(show.store, show.room, show.currency))?.id !== productId) {
    return { status: 409, body: { error: 'this product is not on the show any more' } };
  }
  const result = await order(show.store, productId, identityOf(session), show.currency);
  if (result === 'not_found') return { status: 404, body: { error: 'no such product' } };
  if (result === 'sold_out') return { status: 409, body: { error: 'sold out' } };

  // The new sold count and stock, on everyone's card.
  try {
    await show.rest.rooms.sendMessage(show.room, { topic: 'product', payload: JSON.stringify(result.card) });
  } catch (err) {
    if (!notFound(err)) throw err;
  }
  return { status: 200, body: { order: result.order, card: result.card } };
}
