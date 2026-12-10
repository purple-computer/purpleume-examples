// The show's rules: who hosts, the room, the card on screen, comments, the
// pin, orders. The Flutter SDK carries only audio and video, so everything
// else of the show lives here and the app reads it with GET /api/feed.
import { randomUUID, timingSafeEqual } from 'node:crypto';

import { withLock } from './kv.mjs';

// Today's products. In your app they come from your catalog; the price and
// the stock are read here, on the server, never from the host's phone.
export const PRODUCTS = [
  { id: 'mug', name: 'Stoneware mug, indigo glaze', price: 2400, stock: 30 },
  { id: 'teapot', name: 'Cast-iron teapot, 0.8 l', price: 6800, stock: 12 },
  { id: 'tray', name: 'Walnut serving tray', price: 4500, stock: 8 },
];

export const currency = () => (process.env.CURRENCY || 'usd').toLowerCase();

/** One show per deployment. Set SHOW_ROOM to run another one. */
export const roomName = () => process.env.SHOW_ROOM || 'live-shop';

export const identityOf = (s) => `${s.role}-${s.id}`;

/** True when the passcode is HOST_PASSCODE. Without one of 12 characters or more, nobody can host. */
export function hostPasscode(given) {
  const want = process.env.HOST_PASSCODE;
  if (!want || want.length < 12) {
    console.error('Set HOST_PASSCODE to at least 12 characters (see .env.example).');
    return false;
  }
  const a = Buffer.from(given);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Counts a request; true once `key` went over `limit` in `windowSeconds`. */
export async function overLimit(store, key, limit, windowSeconds) {
  const window = Math.floor(Date.now() / (windowSeconds * 1000));
  return (await store.incr(`rate:${key}:${window}`, windowSeconds)) > limit;
}

/** The card of a product, with the sold count from the store. */
export async function cardOf(store, id) {
  const p = PRODUCTS.find((x) => x.id === id);
  if (!p) return null;
  const sold = Number((await store.get(`sold:${id}`)) ?? 0);
  return { id: p.id, name: p.name, price: p.price, currency: currency(), stock: Math.max(0, p.stock - sold), sold };
}

/** The host's Show now: this product's card is on everyone's screen from the next poll. */
export async function feature(store, id) {
  const card = await cardOf(store, id);
  if (!card) return null;
  await store.set(`current:${roomName()}`, id);
  const shown = await store.list(`shown:${roomName()}`);
  if (!shown.includes(id)) await store.push(`shown:${roomName()}`, id, 50);
  return card;
}

export async function addComment(store, session, text) {
  const id = await store.incr(`commentSeq:${roomName()}`);
  const comment = { id, from: session.name, identity: identityOf(session), text };
  await store.push(`comments:${roomName()}`, comment, 50);
  return comment;
}

export async function pin(store, commentId) {
  const comment = (await store.list(`comments:${roomName()}`)).find((c) => c.id === commentId);
  if (!comment) return null;
  await store.set(`pinned:${roomName()}`, comment);
  return comment;
}

/**
 * Everything of the show that is not audio or video, for GET /api/feed: the
 * card on screen, the pinned comment, the comments after `after`, the
 * products shown so far, and whether the host ended the show. The app asks
 * every two seconds, so a viewer who joins late has the card at once.
 */
export async function feed(store, after = 0) {
  const room = roomName();
  const current = await store.get(`current:${room}`);
  const comments = await store.list(`comments:${room}`);
  const shown = await store.list(`shown:${room}`);
  return {
    card: current ? await cardOf(store, current) : null,
    pinned: await store.get(`pinned:${room}`),
    comments: comments.filter((c) => c.id > after),
    shown: (await Promise.all(shown.map((id) => cardOf(store, id)))).filter(Boolean),
    ended: (await store.get(`ended:${room}`)) === true,
  };
}

/** A new show in the same room: the host's next token clears what the last show left. */
export async function startShow(store) {
  const room = roomName();
  if ((await store.get(`ended:${room}`)) !== true) return;
  for (const key of ['ended', 'current', 'pinned', 'comments', 'shown']) await store.del(`${key}:${room}`);
}

export async function endShow(store) {
  await store.set(`ended:${roomName()}`, true);
}

/**
 * Takes one of the product's stock for the buyer, or says it is sold out. The
 * lock keeps two buyers of the last item from both getting it.
 */
export async function order(store, productId, buyer) {
  return withLock(store, `stock:${productId}`, async () => {
    const card = await cardOf(store, productId);
    if (!card) return 'not_found';
    if (card.stock <= 0) return 'sold_out';
    await store.incr(`sold:${productId}`);
    const o = { id: `ord_${randomUUID()}`, productId, buyer, show: roomName(), amount: card.price, currency: card.currency, at: Date.now() };
    await store.push('orders', o, 1000);
    return { order: o, card: { ...card, stock: card.stock - 1, sold: card.sold + 1 } };
  });
}
